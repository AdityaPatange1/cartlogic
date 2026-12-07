import type { OrderItem } from './order-item.ts';

/**
 * Order: a successfully placed purchase, created by checking out a Cart.
 *
 * Purpose
 *   The permanent record of what a customer bought, what it cost, and how the total was calculated,
 *   including any coupon. Successful checkout is treated as successful payment (no payment step is
 *   modelled), so every Order is "placed". Orders drive coupon milestones (every n-th order) and
 *   the admin sales report.
 *
 * Lifecycle
 *   Created exactly once per cart, atomically, inside the checkout write transaction. The same
 *   transaction validates stock and coupon, writes this order and its items, decrements inventory,
 *   claims the coupon and closes the cart. Either all of it commits or none of it does. After that
 *   the order is immutable: no edits, cancellations or refunds in scope.
 *
 * Money (all integer minor units / cents; no floating point anywhere)
 *   subtotalCents = Σ items[].lineTotalCents
 *   discountCents = round_half_up(subtotalCents × discountPercent / 100), capped at subtotalCents
 *                   (0 when no coupon was used)
 *   totalCents    = subtotalCents − discountCents   (therefore 0 ≤ totalCents ≤ subtotalCents)
 *
 * Invariants
 *   - I2/I3: at most one order per cart (`UNIQUE (cart_id)`). A retried checkout returns this order.
 *   - I4: a coupon is redeemed by at most one order (`UNIQUE (coupon_code)`).
 *   - I7: `0 ≤ discountCents ≤ subtotalCents` and `totalCents = subtotalCents − discountCents`
 *     (CHECK constraints). Totals can never be negative.
 *   - `couponCode` and `discountPercent` are both set or both null, and `discountCents` is 0
 *     whenever no coupon was used (CHECK constraints).
 *   - I8: `items` is an immutable snapshot (see OrderItem).
 *
 * Relationships: belongs to one Cart (`cartId`). Has many OrderItems. Optionally references the
 * Coupon it redeemed (`couponCode`).
 *
 * Persistence: table `orders`, plus `order_items` for `items`.
 */
export interface Order {
  /** Random UUID (v4). Primary key, used in `GET /orders/:orderId`. */
  id: string;

  /**
   * 1-based sequence number of successfully placed orders (`UNIQUE`). It is allocated as
   * `MAX + 1` inside the checkout write transaction, which holds the write lock, so numbers are
   * gap-free and never duplicated. Coupon milestones are derived from the *count* of orders, not
   * from this number.
   */
  orderNumber: number;

  /** The cart this order was created from (`UNIQUE`: one order per cart). */
  cartId: string;

  /** Sum of all item line totals, in integer cents, before any discount. `>= 0`. */
  subtotalCents: number;

  /**
   * Discount granted, in integer cents. 0 without a coupon. Otherwise `discountPercent` of the
   * subtotal, rounded half-up to the cent and capped at the subtotal.
   */
  discountCents: number;

  /** Amount charged: `subtotalCents − discountCents`, in integer cents. Never negative. */
  totalCents: number;

  /**
   * The redeemed coupon's code (normalised to upper case), or null if none was used. At most one
   * coupon per order, with no stacking.
   */
  couponCode: string | null;

  /**
   * The coupon's percentage (1–100) as applied to this order, or null without a coupon. Copied
   * from the coupon so the discount stays explainable from the order alone.
   */
  discountPercent: number | null;

  /** When the order was placed (ISO-8601 UTC). */
  createdAt: string;

  /** What was bought, frozen at checkout. Non-empty: an empty cart cannot be checked out. */
  items: OrderItem[];
}
