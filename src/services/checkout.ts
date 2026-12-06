import { randomUUID } from 'node:crypto';
import { writeTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { AppError, invariant } from '../errors.ts';
import { lineTotal, percentDiscount, sumCents } from '../money.ts';
import { cartLines, requireCartRow } from './carts.ts';
import { findCouponRow, normalizeCouponCode } from './coupons.ts';
import { findOrderRowByCart, toOrderView, type OrderView } from './orders.ts';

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
 * Everything below runs in one BEGIN IMMEDIATE transaction, so no other writer can change stock or
 * the cart between the checks and the writes. Any failure rolls everything back.
 *
 * Idempotency: the cart is the natural idempotency key, because a cart can produce at most one
 * order (also enforced by UNIQUE(orders.cart_id)). A repeated checkout of an already checked-out
 * cart with the same coupon (or none) returns the original order (replayed = true) and has no side
 * effects. A different coupon is a conflict: the client asked for something other than what
 * happened.
 *
 * Coupons: the coupon is validated and marked redeemed inside the same transaction that creates the
 * order. If anything fails, the redemption rolls back with it, so a failed checkout never consumes
 * a coupon. Two checkouts racing for one coupon are serialised by the write lock: the second sees
 * it as redeemed. UNIQUE(orders.coupon_code) backs this up at the database level.
 */
export function checkout(db: DB, cartId: string, request: CheckoutRequest = {}): CheckoutResult {
  return writeTransaction(db, () => {
    const cart = requireCartRow(db, cartId);
    const couponCode = request.couponCode === undefined ? null : normalizeCouponCode(request.couponCode);

    if (cart.status === 'checked_out') {
      const existing = findOrderRowByCart(db, cartId);
      invariant(existing, `checked-out cart ${cartId} has no order`);
      if (existing.coupon_code !== couponCode) {
        throw new AppError('CART_ALREADY_CHECKED_OUT', 'Cart was already checked out with a different coupon', {
          cartId,
          orderId: existing.id,
          couponCode: existing.coupon_code,
        });
      }
      return { order: toOrderView(db, existing), replayed: true };
    }

    const lines = cartLines(db, cartId);
    if (lines.length === 0) {
      throw new AppError('CART_EMPTY', 'Cannot check out an empty cart', { cartId });
    }

    const shortages = lines
      .filter((l) => l.quantity > l.inventory)
      .map((l) => ({ productId: l.product_id, requested: l.quantity, available: l.inventory }));
    if (shortages.length > 0) {
      throw new AppError('INSUFFICIENT_INVENTORY', 'Not enough inventory to fulfil the cart', { items: shortages });
    }

    // Price at the *current* product price (documented decision: no price locking in carts).
    const priced = lines.map((l) => ({ ...l, lineTotalCents: lineTotal(l.price_cents, l.quantity) }));
    const subtotalCents = sumCents(priced.map((l) => l.lineTotalCents));

    let discountPercent: number | null = null;
    if (couponCode !== null) {
      const coupon = findCouponRow(db, couponCode);
      if (!coupon) {
        throw new AppError('COUPON_NOT_FOUND', `Coupon ${couponCode} does not exist`, { couponCode });
      }
      if (coupon.redeemed_order_id !== null) {
        throw new AppError('COUPON_ALREADY_REDEEMED', `Coupon ${couponCode} has already been redeemed`, { couponCode });
      }
      discountPercent = coupon.discount_percent;
    }
    const discountCents = discountPercent === null ? 0 : percentDiscount(subtotalCents, discountPercent);
    const totalCents = subtotalCents - discountCents;
    invariant(totalCents >= 0 && discountCents <= subtotalCents, 'discount exceeds subtotal');

    const orderId = randomUUID();
    const now = new Date().toISOString();
    const { next } = db.prepare('SELECT COALESCE(MAX(order_number), 0) + 1 AS next FROM orders').get() as {
      next: number;
    };

    db.prepare(
      `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(orderId, next, cartId, subtotalCents, discountCents, totalCents, couponCode, discountPercent, now);

    const insertItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    // Conditional decrement: defence in depth on top of the check above and the CHECK constraint.
    const decrement = db.prepare(
      'UPDATE products SET inventory = inventory - ?, updated_at = ? WHERE id = ? AND inventory >= ?',
    );
    for (const l of priced) {
      insertItem.run(orderId, l.product_id, l.name, l.price_cents, l.quantity, l.lineTotalCents);
      const { changes } = decrement.run(l.quantity, now, l.product_id, l.quantity);
      invariant(changes === 1, `inventory for ${l.product_id} changed inside the checkout transaction`);
    }

    if (couponCode !== null) {
      // Conditional claim: only succeeds if nobody redeemed the coupon in the meantime.
      const { changes } = db
        .prepare('UPDATE coupons SET redeemed_order_id = ?, redeemed_at = ? WHERE code = ? AND redeemed_order_id IS NULL')
        .run(orderId, now, couponCode);
      if (changes !== 1) {
        throw new AppError('COUPON_ALREADY_REDEEMED', `Coupon ${couponCode} has already been redeemed`, { couponCode });
      }
    }

    db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = ? WHERE id = ?`).run(now, cartId);

    const order = findOrderRowByCart(db, cartId);
    invariant(order, 'order just inserted is missing');
    return { order: toOrderView(db, order), replayed: false };
  });
}
