import { randomInt } from 'node:crypto';
import type { CouponView, RewardsStatus } from '../api/responses.ts';
import type { CouponConfig } from '../config.ts';
import type { CouponRecord } from '../db/records.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';

export type { CouponView, RewardsStatus };

// No 0/O/1/I/L, so codes can be read aloud and typed without ambiguity.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Coupon codes are case-insensitive and whitespace-tolerant on input, and stored upper-case. */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

function generateCode(discountPercent: number): string {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `SAVE${discountPercent}-${suffix}`;
}

export function toCouponView(coupon: CouponRecord): CouponView {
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

export function listCoupons(store: DataStore): CouponView[] {
  return store.coupons.list().map(toCouponView);
}

export function rewardsStatus(store: DataStore, config: CouponConfig): RewardsStatus {
  const ordersPlaced = store.orders.count();
  const latestMilestone = Math.floor(ordersPlaced / config.nthOrder) * config.nthOrder;
  // "At or after" rather than "equal": if n is reconfigured, a coupon already issued for a later
  // milestone also counts as rewarding this one, so a config change cannot mint extra coupons.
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
 * Admin: generate the coupon for the latest reached milestone, if it has not been rewarded yet.
 *
 * Only the *latest* milestone is eligible. If milestones 5 and 10 were both reached before anyone
 * asked, one coupon is generated (for 10) and milestone 5 is forfeited. The read of the order count
 * and the insert run in one write unit of work (lock held throughout), and UNIQUE(coupons.milestone)
 * backs it up, so concurrent requests produce exactly one coupon per milestone.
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

    const coupon: CouponRecord = {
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
