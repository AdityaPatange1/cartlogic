import { randomUUID } from 'node:crypto';
import type { OrderRecord } from '../db/records.ts';
import type { DataStore } from '../db/store.ts';
import { AppError, invariant } from '../errors.ts';
import { lineTotal, percentDiscount, sumCents } from '../money.ts';
import { requireCart } from './carts.ts';
import { normalizeCouponCode } from './coupons.ts';
import { toOrderView, type OrderView } from './orders.ts';

export interface CheckoutRequest {
  couponCode?: string | undefined;
}

export interface CheckoutResult {
  order: OrderView;
  /** true when this request repeated an already-completed checkout and created nothing new. */
  replayed: boolean;
}

/**
 * Turn an open cart into an order, atomically.
 *
 * Everything below runs in one write unit of work (BEGIN IMMEDIATE), so no other writer can change
 * stock or the cart between the checks and the writes. Any failure rolls everything back.
 *
 * Idempotency: the cart is the natural idempotency key, because a cart can produce at most one
 * order (also enforced by UNIQUE(orders.cart_id)). A repeated checkout of an already checked-out
 * cart with the same coupon (or none) returns the original order (replayed = true) and has no side
 * effects. A different coupon is a conflict: the client asked for something other than what
 * happened.
 *
 * Coupons: the coupon is validated and claimed inside the same unit of work that creates the order.
 * If anything fails, the claim rolls back with it, so a failed checkout never consumes a coupon.
 * Two checkouts racing for one coupon are serialised by the write lock: the second sees it as
 * redeemed. UNIQUE(orders.coupon_code) backs this up at the database level.
 */
export function checkout(store: DataStore, cartId: string, request: CheckoutRequest = {}): CheckoutResult {
  return store.write(() => {
    const cart = requireCart(store, cartId);
    const couponCode = request.couponCode === undefined ? null : normalizeCouponCode(request.couponCode);

    if (cart.status === 'checked_out') {
      const existing = store.orders.findByCartId(cartId);
      invariant(existing, `checked-out cart ${cartId} has no order`);
      if (existing.couponCode !== couponCode) {
        throw new AppError('CART_ALREADY_CHECKED_OUT', 'Cart was already checked out with a different coupon', {
          cartId,
          orderId: existing.id,
          couponCode: existing.couponCode,
        });
      }
      return { order: toOrderView(existing), replayed: true };
    }

    const lines = store.carts.lines(cartId);
    if (lines.length === 0) {
      throw new AppError('CART_EMPTY', 'Cannot check out an empty cart', { cartId });
    }

    const shortages = lines
      .filter((l) => l.quantity > l.inventory)
      .map((l) => ({ productId: l.productId, requested: l.quantity, available: l.inventory }));
    if (shortages.length > 0) {
      throw new AppError('INSUFFICIENT_INVENTORY', 'Not enough inventory to fulfil the cart', { items: shortages });
    }

    // Price at the *current* product price (documented decision: no price locking in carts).
    const items = lines.map((l) => ({
      productId: l.productId,
      productName: l.name,
      unitPriceCents: l.priceCents,
      quantity: l.quantity,
      lineTotalCents: lineTotal(l.priceCents, l.quantity),
    }));
    const subtotalCents = sumCents(items.map((i) => i.lineTotalCents));

    let discountPercent: number | null = null;
    if (couponCode !== null) {
      const coupon = store.coupons.findByCode(couponCode);
      if (!coupon) {
        throw new AppError('COUPON_NOT_FOUND', `Coupon ${couponCode} does not exist`, { couponCode });
      }
      if (coupon.redeemedOrderId !== null) {
        throw new AppError('COUPON_ALREADY_REDEEMED', `Coupon ${couponCode} has already been redeemed`, { couponCode });
      }
      discountPercent = coupon.discountPercent;
    }
    const discountCents = discountPercent === null ? 0 : percentDiscount(subtotalCents, discountPercent);
    const totalCents = subtotalCents - discountCents;
    invariant(totalCents >= 0 && discountCents <= subtotalCents, 'discount exceeds subtotal');

    const now = new Date().toISOString();
    const order: OrderRecord = {
      id: randomUUID(),
      orderNumber: store.orders.nextOrderNumber(),
      cartId,
      subtotalCents,
      discountCents,
      totalCents,
      couponCode,
      discountPercent,
      createdAt: now,
      items,
    };
    store.orders.insert(order);

    // Conditional decrements: defence in depth on top of the shortage check above and the CHECK constraint.
    for (const item of items) {
      const taken = store.products.decrementInventory(item.productId, item.quantity, now);
      invariant(taken, `inventory for ${item.productId} changed inside the checkout transaction`);
    }

    // Conditional claim: only succeeds if nobody redeemed the coupon in the meantime.
    if (couponCode !== null && !store.coupons.claim(couponCode, order.id, now)) {
      throw new AppError('COUPON_ALREADY_REDEEMED', `Coupon ${couponCode} has already been redeemed`, { couponCode });
    }

    invariant(store.carts.markCheckedOut(cartId, now), `cart ${cartId} was not open at commit`);
    return { order: toOrderView(order), replayed: false };
  });
}
