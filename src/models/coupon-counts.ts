/**
 * Report coupon counts by status. Computed on demand. `generated = available + redeemed`.
 */
export interface CouponCounts {
  /** All coupons ever generated. */
  generated: number;
  /** Not used yet. */
  available: number;
  /** Used by an order. */
  redeemed: number;
}
