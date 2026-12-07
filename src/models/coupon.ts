/**
 * A single-use x% coupon, earned when the order count reaches a milestone (every nth order).
 *
 * Life: an admin generates it (`available`), then one checkout redeems it (`redeemed`). The claim
 * happens inside the checkout transaction, so a failed checkout never uses it up. One coupon per
 * milestone, one order per coupon (DB-enforced). No expiry, no stacking; anyone with the code can
 * use it.
 *
 * Status isn't stored: a coupon is redeemed when `redeemedOrderId` is set. Table: `coupons`.
 */
export interface Coupon {
  /** Code customers enter, e.g. `SAVE10-ZSSZY7WF` (stored upper-case). */
  code: string;
  /** The order count that earned it, e.g. 5, 10, 15. */
  milestone: number;
  /** Percent off, fixed when the coupon was generated. */
  discountPercent: number;
  /** When it was generated (ISO-8601). */
  createdAt: string;
  /** Order that used it, or null while available. */
  redeemedOrderId: string | null;
  /** When it was used, or null while available. */
  redeemedAt: string | null;
}
