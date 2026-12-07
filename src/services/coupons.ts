/**
 * Coupon service: milestone tracking, admin coupon generation, and coupon code handling.
 *
 * Business rules owned here:
 * - **Milestones.** Every n-th successfully placed order (n = `COUPON_NTH_ORDER`) reaches a
 *   milestone. *All* placed orders count, including ones that used a coupon. Milestones are derived
 *   from the order count, never stored.
 * - **Latest milestone only.** An admin request generates at most one coupon, for the latest
 *   reached milestone, and only if it (or a later one) hasn't been rewarded. Older unrewarded
 *   milestones are forfeited.
 * - **One coupon per milestone** (I6), even under concurrent requests: count and insert share one
 *   write unit of work, backed by `UNIQUE (coupons.milestone)`.
 * - **Snapshot of x.** A coupon stores the configured percentage at generation time, so later
 *   configuration changes never alter it.
 *
 * Redemption happens in the checkout service, inside the order's transaction.
 */
import { randomInt } from 'node:crypto';
import type { CouponView, RewardsStatus } from '../api/responses.ts';
import type { CouponConfig } from '../config.ts';
import type { Coupon } from '../models/index.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';

export type { CouponView, RewardsStatus };

/** Characters used in generated codes. No 0/O/1/I/L, so codes can be read aloud and typed without ambiguity. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Normalise a coupon code as entered by a client. Codes are stored upper-case, so input is matched
 * case-insensitively and surrounding whitespace is ignored.
 *
 * @example
 * normalizeCouponCode('  save10-zsszy7wf ') // 'SAVE10-ZSSZY7WF'
 *
 * @param code - The code as the client sent it.
 * @returns The canonical form used for lookups and storage.
 */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Create a new random coupon code of the form `SAVE{x}-XXXXXXXX`.
 *
 * The 8-character suffix is drawn from {@link CODE_ALPHABET} (31 symbols, so about 8.5 × 10^11
 * possibilities) with a cryptographically secure RNG, which makes codes impractical to guess. A
 * collision would be rejected by the `coupons.code` primary key and roll the generation back.
 *
 * @param discountPercent - The coupon's percentage, embedded in the prefix for readability.
 * @returns A fresh code, e.g. `SAVE10-ZSSZY7WF`.
 */
function generateCode(discountPercent: number): string {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `SAVE${discountPercent}-${suffix}`;
}

/**
 * Map a {@link Coupon} to its API representation. `status` is derived: a coupon is `available`
 * until an order redeems it.
 *
 * @param coupon - The coupon model.
 * @returns The `Coupon` response body as documented in the OpenAPI spec.
 */
export function toCouponView(coupon: Coupon): CouponView {
  return {
    code: coupon.code,
    milestone: coupon.milestone,
    discountPercent: coupon.discountPercent,
    status: coupon.redeemedOrderId === null ? 'available' : 'redeemed',
    createdAt: coupon.createdAt,
    redeemedOrderId: coupon.redeemedOrderId,
    redeemedAt: coupon.redeemedAt,
  };
}

/**
 * Admin: list every coupon (`GET /admin/coupons`), ordered by milestone. This is the listing the
 * sales report's coupon counts reconcile against.
 *
 * @param store - Data store to read from.
 * @returns All coupons with their derived status.
 */
export function listCoupons(store: DataStore): CouponView[] {
  return store.coupons.list().map(toCouponView);
}

/**
 * Compute where the store stands relative to coupon milestones. This is read-only: reporting
 * eligibility never generates a coupon.
 *
 * - `latestMilestone = floor(ordersPlaced / n) × n` (0 when none has been reached).
 * - The latest milestone counts as rewarded if a coupon exists for it *or any later* milestone. If
 *   n is reconfigured, a coupon already issued for a later milestone keeps a config change from
 *   minting extra coupons for past orders.
 *
 * @example
 * // n = 5, 12 orders placed, no coupons yet:
 * // { latestMilestone: 10, latestMilestoneRewarded: false, eligibleForGeneration: true, ordersUntilNextMilestone: 3 }
 *
 * @param store - Data store to read from. Call inside a unit of work for a consistent result.
 * @param config - The configured milestone interval (n) and discount (x).
 * @returns Milestone progress and whether a coupon can be generated right now.
 */
export function rewardsStatus(store: DataStore, config: CouponConfig): RewardsStatus {
  const ordersPlaced = store.orders.count();
  const latestMilestone = Math.floor(ordersPlaced / config.nthOrder) * config.nthOrder;
  const latestMilestoneRewarded =
    latestMilestone > 0 && store.coupons.firstCodeAtOrAfterMilestone(latestMilestone) !== undefined;
  return {
    nthOrder: config.nthOrder,
    discountPercent: config.discountPercent,
    ordersPlaced,
    latestMilestone,
    latestMilestoneRewarded,
    eligibleForGeneration: latestMilestone > 0 && !latestMilestoneRewarded,
    ordersUntilNextMilestone: config.nthOrder - (ordersPlaced % config.nthOrder),
  };
}

/**
 * Admin: generate the coupon for the latest reached milestone, if it hasn't been rewarded yet
 * (`POST /admin/coupons`).
 *
 * Only the *latest* milestone is eligible. If milestones 5 and 10 were both reached before anyone
 * asked, one coupon is generated (for 10) and milestone 5 is forfeited. Reading the order count and
 * inserting the coupon happen in one write unit of work (lock held throughout), backed by
 * `UNIQUE (coupons.milestone)`, so concurrent requests produce exactly one coupon per milestone and
 * the rest fail with `MILESTONE_ALREADY_REWARDED`.
 *
 * @param store - Data store to write to.
 * @param config - Milestone interval n, and the discount x to snapshot onto the new coupon.
 * @returns The newly generated, available coupon.
 * @throws AppError `MILESTONE_NOT_REACHED` (409) when fewer than n orders have been placed. `details` has the progress counters.
 * @throws AppError `MILESTONE_ALREADY_REWARDED` (409) when the latest milestone already has a coupon. `details.couponCode` names it.
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503).
 */
export function generateCoupon(store: DataStore, config: CouponConfig): CouponView {
  return store.write(() => {
    const status = rewardsStatus(store, config);
    if (status.latestMilestone === 0) {
      throw new AppError(
        'MILESTONE_NOT_REACHED',
        `No coupon available yet: one is earned every ${config.nthOrder} orders`,
        { ordersPlaced: status.ordersPlaced, nthOrder: config.nthOrder, ordersUntilNextMilestone: status.ordersUntilNextMilestone },
      );
    }
    if (status.latestMilestoneRewarded) {
      throw new AppError('MILESTONE_ALREADY_REWARDED', `Milestone ${status.latestMilestone} already has a coupon`, {
        milestone: status.latestMilestone,
        couponCode: store.coupons.firstCodeAtOrAfterMilestone(status.latestMilestone),
        ordersPlaced: status.ordersPlaced,
        ordersUntilNextMilestone: status.ordersUntilNextMilestone,
      });
    }

    const coupon: Coupon = {
      code: generateCode(config.discountPercent),
      milestone: status.latestMilestone,
      discountPercent: config.discountPercent,
      createdAt: new Date().toISOString(),
      redeemedOrderId: null,
      redeemedAt: null,
    };
    store.coupons.insert(coupon);
    return toCouponView(coupon);
  });
}
