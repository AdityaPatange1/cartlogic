/**
 * How a coupon came to exist: earned by an order milestone, or issued by an admin.
 */
export type CouponKind = "milestone" | "manual";

/**
 * A single-use percent-off coupon.
 *
 * Milestone coupons are earned every nth order (one per milestone). Manual coupons are issued by
 * an admin with any percent and, optionally, a chosen code; they never affect milestones.
 *
 * Either way, one checkout redeems it, inside the checkout transaction, so a failed checkout never
 * uses it up. One order per coupon (DB-enforced). No expiry or stacking; anyone with the code can
 * use it. A coupon is redeemed when `redeemedOrderId` is set. Table: `coupons`.
 */
export interface Coupon {
  /** Code customers enter, e.g. `SAVE10-ZSSZY7WF` or `WELCOME20` (stored upper-case). */
  code: string;
  /** `milestone` or `manual`. */
  kind: CouponKind;
  /** The order count that earned it (5, 10, …); null for manual coupons. */
  milestone: number | null;
  /** Percent off, fixed when the coupon was created. */
  discountPercent: number;
  /** When it was created (ISO-8601). */
  createdAt: string;
  /** Order that used it, or null while available. */
  redeemedOrderId: string | null;
  /** When it was used, or null while available. */
  redeemedAt: string | null;
}
