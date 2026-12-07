/**
 * Coupon milestones and generation.
 *
 * Every nth placed order reaches a milestone. An admin can then generate one x% coupon,
 * but only for the latest milestone. Older unrewarded ones are forfeited.
 * Admins can also issue manual coupons at any time; those never touch milestones.
 * Redemption happens in checkout.
 */
import { randomInt } from "node:crypto";
import type { CouponView, RewardsStatus } from "../api/responses.ts";
import type { CouponConfig } from "../config.ts";
import type { Coupon } from "../models/index.ts";
import type { DataStore } from "../db/store.ts";
import { AppError } from "../errors.ts";

export type { CouponView, RewardsStatus };

/** Code characters, without look-alikes (0/O, 1/I/L). */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * Normalise a code as typed by a customer: trimmed and upper-cased.
 *
 * @param code - The code as entered.
 * @returns The stored form, e.g. `SAVE10-ZSSZY7WF`.
 */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Make a random code like `SAVE10-ZSSZY7WF` (8 random characters, crypto RNG).
 *
 * @param discountPercent - Shown in the prefix.
 * @returns A new code.
 */
function generateCode(discountPercent: number): string {
  let suffix = "";
  for (let i = 0; i < 8; i++)
    suffix += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `SAVE${discountPercent}-${suffix}`;
}

/**
 * A random code that no coupon uses yet. Collisions are astronomically rare, but a custom code
 * could happen to match, so check rather than hope.
 *
 * @param store - Data store (call inside `store.write`).
 * @param discountPercent - Shown in the prefix.
 * @returns An unused code.
 */
function unusedCode(store: DataStore, discountPercent: number): string {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode(discountPercent);
    if (!store.coupons.findByCode(code)) return code;
  }
  throw new Error("Could not generate an unused coupon code");
}

/**
 * Map a coupon to its API shape. Status is `available` until an order uses it.
 *
 * @param coupon - The coupon.
 * @returns The API view.
 */
export function toCouponView(coupon: Coupon): CouponView {
  return {
    code: coupon.code,
    kind: coupon.kind,
    milestone: coupon.milestone,
    discountPercent: coupon.discountPercent,
    status: coupon.redeemedOrderId === null ? "available" : "redeemed",
    createdAt: coupon.createdAt,
    redeemedOrderId: coupon.redeemedOrderId,
    redeemedAt: coupon.redeemedAt,
  };
}

/**
 * List all coupons by milestone (`GET /admin/coupons`).
 *
 * @param store - Data store.
 * @returns Every coupon.
 */
export function listCoupons(store: DataStore): CouponView[] {
  return store.coupons.list().map(toCouponView);
}

/**
 * Work out milestone progress. Read-only.
 *
 * The latest milestone is `floor(orders / n) × n`. It counts as rewarded if a coupon exists for
 * it or any later milestone, so changing n can't mint coupons for old orders.
 *
 * @param store - Data store.
 * @param config - n and x.
 * @returns Progress and whether a coupon can be generated now.
 */
export function rewardsStatus(
  store: DataStore,
  config: CouponConfig,
): RewardsStatus {
  const ordersPlaced = store.orders.count();
  const latestMilestone =
    Math.floor(ordersPlaced / config.nthOrder) * config.nthOrder;
  const latestMilestoneRewarded =
    latestMilestone > 0 &&
    store.coupons.firstCodeAtOrAfterMilestone(latestMilestone) !== undefined;
  return {
    nthOrder: config.nthOrder,
    discountPercent: config.discountPercent,
    ordersPlaced,
    latestMilestone,
    latestMilestoneRewarded,
    eligibleForGeneration: latestMilestone > 0 && !latestMilestoneRewarded,
    ordersUntilNextMilestone:
      config.nthOrder - (ordersPlaced % config.nthOrder),
  };
}

/**
 * Generate the coupon for the latest milestone (`POST /admin/coupons`).
 * Concurrent requests still produce exactly one coupon per milestone.
 *
 * @param store - Data store.
 * @param config - n, and the x% to give the new coupon.
 * @returns The new coupon.
 * @throws AppError MILESTONE_NOT_REACHED or MILESTONE_ALREADY_REWARDED (409).
 */
export function generateCoupon(
  store: DataStore,
  config: CouponConfig,
): CouponView {
  return store.write(() => {
    const status = rewardsStatus(store, config);
    if (status.latestMilestone === 0) {
      throw new AppError(
        "MILESTONE_NOT_REACHED",
        `No coupon available yet: one is earned every ${config.nthOrder} orders`,
        {
          ordersPlaced: status.ordersPlaced,
          nthOrder: config.nthOrder,
          ordersUntilNextMilestone: status.ordersUntilNextMilestone,
        },
      );
    }
    if (status.latestMilestoneRewarded) {
      throw new AppError(
        "MILESTONE_ALREADY_REWARDED",
        `Milestone ${status.latestMilestone} already has a coupon`,
        {
          milestone: status.latestMilestone,
          couponCode: store.coupons.firstCodeAtOrAfterMilestone(
            status.latestMilestone,
          ),
          ordersPlaced: status.ordersPlaced,
          ordersUntilNextMilestone: status.ordersUntilNextMilestone,
        },
      );
    }

    const coupon: Coupon = {
      code: unusedCode(store, config.discountPercent),
      kind: "milestone",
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

/** What an admin specifies for a manual coupon. */
export interface ManualCouponRequest {
  /** Percent off, 1–100. */
  discountPercent: number;
  /** Custom code (any case); omit for a random one. */
  code?: string | undefined;
}

/**
 * Issue a coupon outside the milestone scheme (`POST /admin/coupons/manual`).
 * It redeems like any coupon but never counts toward milestones.
 *
 * @param store - Data store.
 * @param request - Percent off, and an optional custom code.
 * @returns The new coupon.
 * @throws AppError COUPON_CODE_TAKEN (409) if the custom code is already in use.
 */
export function createManualCoupon(
  store: DataStore,
  request: ManualCouponRequest,
): CouponView {
  return store.write(() => {
    let code: string;
    if (request.code === undefined) {
      code = unusedCode(store, request.discountPercent);
    } else {
      code = normalizeCouponCode(request.code);
      if (store.coupons.findByCode(code)) {
        throw new AppError(
          "COUPON_CODE_TAKEN",
          `Coupon code ${code} is already taken`,
          { code },
        );
      }
    }

    const coupon: Coupon = {
      code,
      kind: "manual",
      milestone: null,
      discountPercent: request.discountPercent,
      createdAt: new Date().toISOString(),
      redeemedOrderId: null,
      redeemedAt: null,
    };
    store.coupons.insert(coupon);
    return toCouponView(coupon);
  });
}
