/**
 * OrderTotals: store-wide order and revenue totals, aggregated for the admin sales report.
 *
 * Purpose
 *   Provides the report's order count and its gross, discount and net revenue figures.
 *
 * Shape and origin
 *   A read-only aggregate over the `orders` table, computed on demand and never stored. Each
 *   figure is the sum of the corresponding Order field, so it reconciles exactly with
 *   `GET /admin/orders`.
 *
 * Invariants (all in integer cents)
 *   - `netCents = grossCents − discountCents`. This follows from every Order satisfying
 *     `totalCents = subtotalCents − discountCents`, and the report service re-asserts it.
 *   - `grossCents` equals Σ ProductSales.grossRevenueCents (Σ of all order line totals).
 *   - Discounts are attributed per order, not per product, because a coupon applies to the whole
 *     order subtotal.
 */
export interface OrderTotals {
  /** Number of successfully placed orders. This is also what coupon milestones count. */
  orderCount: number;

  /** Σ Order.subtotalCents: revenue before discounts. */
  grossCents: number;

  /** Σ Order.discountCents: total value of coupons redeemed. */
  discountCents: number;

  /** Σ Order.totalCents: revenue actually charged (gross − discounts). */
  netCents: number;
}
