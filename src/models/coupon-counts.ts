/**
 * CouponCounts: how many coupons exist, by status, for the admin sales report.
 *
 * Purpose
 *   Answers "coupons generated, available and redeemed".
 *
 * Shape and origin
 *   A read-only aggregate over the `coupons` table, computed on demand and never stored. Status is
 *   derived from `redeemed_order_id` (null ⇒ available), exactly as for Coupon, so the counts
 *   reconcile with `GET /admin/coupons`.
 *
 * Invariants
 *   - `generated = available + redeemed`. Every coupon is in exactly one of the two states, and
 *     there is no expiry or cancellation state.
 *   - `redeemed` equals the number of orders with a non-null `couponCode`, since each redemption
 *     links exactly one order and one coupon.
 */
export interface CouponCounts {
  /** All coupons ever generated (one per rewarded milestone). */
  generated: number;

  /** Coupons not yet redeemed, which can still be used at checkout. */
  available: number;

  /** Coupons already used by an order. */
  redeemed: number;
}
