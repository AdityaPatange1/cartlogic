/**
 * Report coupon counts. Computed on demand.
 * `generated = available + redeemed = milestoneGenerated + manualGenerated`.
 */
export interface CouponCounts {
  /** All coupons ever generated. */
  generated: number;
  /** Not used yet. */
  available: number;
  /** Used by an order. */
  redeemed: number;
  /** Earned by order milestones. */
  milestoneGenerated: number;
  /** Issued manually by an admin. */
  manualGenerated: number;
}
