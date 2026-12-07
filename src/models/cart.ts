/**
 * Cart status. A cart moves one way only:
 *
 *     open ──(successful checkout)──▶ checked_out
 *
 * - `open`: lines can be added, changed and removed, and the cart can be checked out.
 * - `checked_out`: terminal. The cart produced exactly one Order and can no longer change. Every
 *   mutation is rejected with CART_ALREADY_CHECKED_OUT, and a repeated checkout replays the
 *   original order.
 *
 * Persistence: `carts.status`, constrained by `CHECK (status IN ('open', 'checked_out'))`.
 */
export type CartStatus = 'open' | 'checked_out';

/**
 * Cart: a customer's in-progress selection of products, and the unit that gets checked out.
 *
 * Purpose
 *   Groups CartLines until checkout turns them into an Order. The cart holds no prices or totals of
 *   its own: views and checkout compute them from the products' *current* prices, so what the
 *   customer sees in the cart is what checkout charges.
 *
 * Lifecycle
 *   1. Created empty and `open` (`POST /carts`), with a random UUID id.
 *   2. Lines are added, changed and removed while `open`. Each change bumps `updatedAt`.
 *   3. Checkout atomically creates the Order and flips the cart to `checked_out`, in the same
 *      transaction. The flip is conditional on the cart still being `open`.
 *
 * Invariants
 *   - I2: a cart produces at most one order. Enforced by the status transition above, and by
 *     `UNIQUE (orders.cart_id)` in the database.
 *   - I3: the cart is the checkout idempotency key. Checking out a `checked_out` cart again
 *     returns its existing order instead of creating another.
 *   - Carts do not reserve inventory. Stock is checked when lines change (advisory) and
 *     authoritatively at checkout.
 *
 * Relationships: has many CartLines (`cart_items.cart_id`). Has at most one Order (`orders.cart_id`).
 *
 * Persistence: table `carts`.
 */
export interface Cart {
  /** Random UUID (v4). Unguessable, so a cart id doubles as a capability to view or modify the cart. */
  id: string;

  /** Where the cart is in its one-way lifecycle. See CartStatus. */
  status: CartStatus;

  /** When the cart was created (ISO-8601 UTC, millisecond precision). */
  createdAt: string;

  /** When the cart last changed: line added, updated or removed, or checkout (ISO-8601 UTC). */
  updatedAt: string;
}
