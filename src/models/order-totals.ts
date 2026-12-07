/**
 * Report totals across all orders. Computed on demand, never stored.
 * `net = gross − discounts`, and gross equals the sum of every product's sales.
 */
export interface OrderTotals {
  /** Orders placed (also what coupon milestones count). */
  orderCount: number;
  /** Sum of subtotals, in cents. */
  grossCents: number;
  /** Sum of discounts, in cents. */
  discountCents: number;
  /** Sum of totals actually charged, in cents. */
  netCents: number;
}
