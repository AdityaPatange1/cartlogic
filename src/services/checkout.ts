/**
 * Checkout service: turns an open cart into a placed order, atomically and idempotently.
 *
 * This is where most of the system's invariants meet:
 * - I1, no overselling: stock is re-checked inside the write lock and taken with conditional
 *   decrements.
 * - I2/I3, one order per cart and retry safety: the cart is the idempotency key.
 * - I4/I5, coupon single use and never lost: the coupon is claimed conditionally, in the same
 *   transaction as the order.
 * - I7, money: integer-cent totals, half-up discount capped at the subtotal.
 * - I8, explainable orders: line items are snapshotted at the price charged.
 *
 * Payment is not modelled. A successful checkout is treated as a successful payment.
 */
import { randomUUID } from 'node:crypto';
import type { Order } from '../models/index.ts';
import type { DataStore } from '../db/store.ts';
import { AppError, invariant } from '../errors.ts';
import { lineTotal, percentDiscount, sumCents } from '../money.ts';
import { requireCart } from './carts.ts';
import { normalizeCouponCode } from './coupons.ts';
import { toOrderView, type OrderView } from './orders.ts';

/** What the client asked for, beyond the cart itself. */
export interface CheckoutRequest {
  /**
   * Optional coupon to redeem. Matched case-insensitively and ignoring surrounding whitespace. It
   * also takes part in replay detection: a retry must name the same coupon (or none) to replay.
   */
  couponCode?: string | undefined;
}

/** Outcome of a checkout call. */
export interface CheckoutResult {
  /** The order: newly created, or the original one when `replayed` is true. */
  order: OrderView;
  /**
   * `true` when this call repeated an already-completed checkout of the same cart and created
   * nothing new. The HTTP layer returns 200 with `Idempotent-Replayed: true` instead of 201.
   */
  replayed: boolean;
}

/**
 * Turn an open cart into an order, atomically (`POST /carts/:cartId/checkout`).
 *
 * **Atomicity.** Everything runs in one write unit of work (`BEGIN IMMEDIATE`), so no other writer
 * can change stock, the coupon or the cart between the checks and the writes. Any thrown error
 * rolls the whole unit back: no order, no stock taken, no coupon consumed, cart still open.
 *
 * **Steps.** The checks run in a fixed order, and the first failure is the error the client sees.
 * This order is documented in the API contract:
 * 1. The cart exists. If it is already checked out, replay or conflict (see below).
 * 2. The cart has at least one line.
 * 3. Current stock covers every line. All shortfalls are reported together.
 * 4. Price every line at the product's *current* price, and compute the subtotal in integer cents.
 * 5. The coupon, if any, exists and is unused. Compute the half-up discount and the total.
 * 6. Insert the order with its line snapshot, take stock with conditional decrements, claim the
 *    coupon conditionally, and close the cart.
 *
 * **Idempotency.** The cart is the natural idempotency key: it can produce at most one order (also
 * enforced by `UNIQUE (orders.cart_id)`). Checking out an already checked-out cart with the same
 * coupon (or none) returns the original order with `replayed: true` and no side effects. A
 * different coupon is a conflict, because the client asked for something other than what happened.
 * A retry after a *failed* attempt is simply evaluated again, since failures leave no trace.
 *
 * **Coupons.** The coupon is validated and claimed in the same unit of work that creates the order,
 * so a failed checkout never consumes it. Two checkouts racing for one coupon are serialised by the
 * write lock, and the second sees it as redeemed. `UNIQUE (orders.coupon_code)` is the database
 * backstop.
 *
 * @example
 * // First call places the order; an identical retry replays it.
 * const first = checkout(store, cartId, { couponCode: 'save10-zsszy7wf' }); // replayed: false
 * const again = checkout(store, cartId, { couponCode: 'SAVE10-ZSSZY7WF' }); // replayed: true, same order
 *
 * @param store - Data store to run the unit of work against.
 * @param cartId - Cart to check out (UUID).
 * @param request - Optional coupon. Defaults to no coupon.
 * @returns The order and whether this call was a replay of an earlier successful checkout.
 * @throws AppError `CART_NOT_FOUND` (404) when no cart has this id.
 * @throws AppError `CART_ALREADY_CHECKED_OUT` (409) when the cart was checked out with a different coupon. `details` names the original order and coupon.
 * @throws AppError `CART_EMPTY` (422) when the cart has no lines.
 * @throws AppError `INSUFFICIENT_INVENTORY` (409) when stock doesn't cover one or more lines. `details.items` lists each shortfall.
 * @throws AppError `COUPON_NOT_FOUND` (422) when the coupon code doesn't exist.
 * @throws AppError `COUPON_ALREADY_REDEEMED` (409) when another order already used the coupon.
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503, safe to retry).
 * @throws Error When an internal invariant is violated (a bug). Everything rolls back and the client gets a 500.
 */
export function checkout(store: DataStore, cartId: string, request: CheckoutRequest = {}): CheckoutResult {
  return store.write(() => {
    const cart = requireCart(store, cartId);
    const couponCode = request.couponCode === undefined ? null : normalizeCouponCode(request.couponCode);

    // 1. Already checked out: replay the original order, or conflict if the request differs.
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

    // 2. Something to buy.
    const lines = store.carts.lines(cartId);
    if (lines.length === 0) {
      throw new AppError('CART_EMPTY', 'Cannot check out an empty cart', { cartId });
    }

    // 3. Stock covers every line. Report every shortfall at once so the client can fix them together.
    const shortages = lines
      .filter((l) => l.quantity > l.inventory)
      .map((l) => ({ productId: l.productId, requested: l.quantity, available: l.inventory }));
    if (shortages.length > 0) {
      throw new AppError('INSUFFICIENT_INVENTORY', 'Not enough inventory to fulfil the cart', { items: shortages });
    }

    // 4. Price at the *current* product price (documented decision: no price locking in carts).
    const items = lines.map((l) => ({
      productId: l.productId,
      productName: l.name,
      unitPriceCents: l.priceCents,
      quantity: l.quantity,
      lineTotalCents: lineTotal(l.priceCents, l.quantity),
    }));
    const subtotalCents = sumCents(items.map((i) => i.lineTotalCents));

    // 5. Coupon exists and is unused. Its percentage was snapshotted when it was generated.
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

    // 6. Persist the order and its immutable line snapshot.
    const now = new Date().toISOString();
    const order: Order = {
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
