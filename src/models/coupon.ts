/**
 * Coupon: a single-use percentage discount earned by reaching an order milestone.
 *
 * Purpose
 *   Rewards purchasing activity. Every n-th successfully placed order (n = `COUPON_NTH_ORDER`)
 *   reaches a *milestone*, and an administrator can then generate one coupon worth x% off
 *   (x = `COUPON_DISCOUNT_PERCENT`) for it. A customer redeems it by passing its code at checkout.
 *   Coupons are bearer codes: there is no customer identity, so anyone holding the code may use it,
 *   once.
 *
 * Lifecycle
 *
 *     (milestone reached) ──admin POST /admin/coupons──▶ available ──successful checkout──▶ redeemed
 *
 *   - Generation: only the *latest* reached milestone (`floor(ordersPlaced / n) × n`) is eligible,
 *     and only if no coupon exists for it or any later milestone. Older unrewarded milestones are
 *     forfeited. Count and insert run in one write transaction.
 *   - Redemption: inside the checkout transaction, a conditional claim
 *     (`… WHERE redeemed_order_id IS NULL`) marks the coupon redeemed by the new order. If the
 *     checkout fails for any reason, the claim rolls back with it and the coupon stays available.
 *   - No expiry, no un-redeeming, no stacking (one coupon per order).
 *
 * Invariants
 *   - I4: redeemed at most once. Enforced by the conditional claim, `UNIQUE (redeemed_order_id)`,
 *     and `UNIQUE (orders.coupon_code)`.
 *   - I5: never consumed by a failed checkout (the claim is in the order's transaction).
 *   - I6: at most one coupon per milestone (`UNIQUE (milestone)`), and only for a reached milestone.
 *   - `redeemedOrderId` and `redeemedAt` are both null (available) or both set (redeemed)
 *     (`CHECK`).
 *
 * Status is derived, not stored: `redeemedOrderId === null` ⇒ available, otherwise redeemed.
 *
 * Persistence: table `coupons`.
 */
export interface Coupon {
  /**
   * The code customers enter, e.g. `SAVE10-ZSSZY7WF`: `SAVE{x}-` plus 8 random characters from an
   * alphabet without look-alikes (no 0/O/1/I/L). Stored upper-case. Input is matched
   * case-insensitively after trimming. Primary key.
   */
  code: string;

  /**
   * The order count that earned this coupon: a positive multiple of n at generation time, such as
   * 5, 10 or 15. `UNIQUE`, so one coupon per milestone.
   */
  milestone: number;

  /**
   * Percentage off the order subtotal, 1–100. Snapshotted from `COUPON_DISCOUNT_PERCENT` when the
   * coupon is generated, so later configuration changes never alter an issued coupon.
   */
  discountPercent: number;

  /** When the coupon was generated (ISO-8601 UTC). */
  createdAt: string;

  /** The order that redeemed this coupon, or null while it is still available. */
  redeemedOrderId: string | null;

  /** When it was redeemed (ISO-8601 UTC), or null while available. Set together with `redeemedOrderId`. */
  redeemedAt: string | null;
}
