import { randomUUID } from 'node:crypto';
import { writeTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { AppError, invariant } from '../errors.ts';
import { lineTotal, sumCents } from '../money.ts';
import { cartLines, requireCartRow } from './carts.ts';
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
 * cart returns the original order (replayed = true) and has no side effects.
 */
export function checkout(db: DB, cartId: string, request: CheckoutRequest = {}): CheckoutResult {
  return writeTransaction(db, () => {
    const cart = requireCartRow(db, cartId);

    if (cart.status === 'checked_out') {
      const existing = findOrderRowByCart(db, cartId);
      invariant(existing, `checked-out cart ${cartId} has no order`);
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
    const discountCents = 0;
    const totalCents = subtotalCents - discountCents;

    const orderId = randomUUID();
    const now = new Date().toISOString();
    const { next } = db.prepare('SELECT COALESCE(MAX(order_number), 0) + 1 AS next FROM orders').get() as {
      next: number;
    };

    db.prepare(
      `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).run(orderId, next, cartId, subtotalCents, discountCents, totalCents, now);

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

    db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = ? WHERE id = ?`).run(now, cartId);

    const order = findOrderRowByCart(db, cartId);
    invariant(order, 'order just inserted is missing');
    return { order: toOrderView(db, order), replayed: false };
  });
}
