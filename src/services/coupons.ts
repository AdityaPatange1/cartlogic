import { randomInt } from 'node:crypto';
import type { CouponConfig } from '../config.ts';
import { writeTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { AppError, invariant } from '../errors.ts';

export interface CouponRow {
  code: string;
  milestone: number;
  discount_percent: number;
  created_at: string;
  redeemed_order_id: string | null;
  redeemed_at: string | null;
}

export interface CouponView {
  code: string;
  milestone: number;
  discountPercent: number;
  status: 'available' | 'redeemed';
  createdAt: string;
  redeemedOrderId: string | null;
  redeemedAt: string | null;
}

export interface RewardsStatus {
  nthOrder: number;
  discountPercent: number;
  ordersPlaced: number;
  /** Highest milestone (a multiple of n) reached so far, or 0 when none has been reached. */
  latestMilestone: number;
  latestMilestoneRewarded: boolean;
  /** true when POST /admin/coupons would generate a coupon right now. */
  eligibleForGeneration: boolean;
  ordersUntilNextMilestone: number;
}

const COUPON_COLUMNS = 'code, milestone, discount_percent, created_at, redeemed_order_id, redeemed_at';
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

export function toCouponView(row: CouponRow): CouponView {
  return {
    code: row.code,
    milestone: row.milestone,
    discountPercent: row.discount_percent,
    status: row.redeemed_order_id === null ? 'available' : 'redeemed',
    createdAt: row.created_at,
    redeemedOrderId: row.redeemed_order_id,
    redeemedAt: row.redeemed_at,
  };
}

export function findCouponRow(db: DB, code: string): CouponRow | undefined {
  return db.prepare(`SELECT ${COUPON_COLUMNS} FROM coupons WHERE code = ?`).get(normalizeCouponCode(code)) as
    | CouponRow
    | undefined;
}

export function listCoupons(db: DB): CouponView[] {
  const rows = db.prepare(`SELECT ${COUPON_COLUMNS} FROM coupons ORDER BY milestone`).all() as CouponRow[];
  return rows.map(toCouponView);
}

export function rewardsStatus(db: DB, config: CouponConfig): RewardsStatus {
  const ordersPlaced = db.prepare('SELECT COUNT(*) FROM orders').pluck().get() as number;
  const latestMilestone = Math.floor(ordersPlaced / config.nthOrder) * config.nthOrder;
  // ">=" rather than "=": if n is reconfigured, a coupon already issued for a later milestone also
  // counts as rewarding this one, so a config change cannot mint extra coupons for past orders.
  const latestMilestoneRewarded =
    latestMilestone > 0 &&
    db.prepare('SELECT 1 FROM coupons WHERE milestone >= ? LIMIT 1').get(latestMilestone) !== undefined;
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
 * and the insert run in one immediate transaction, and UNIQUE(coupons.milestone) backs it up, so
 * concurrent requests produce exactly one coupon per milestone.
 */
export function generateCoupon(db: DB, config: CouponConfig): CouponView {
  return writeTransaction(db, () => {
    const status = rewardsStatus(db, config);
    if (status.latestMilestone === 0) {
      throw new AppError(
        'MILESTONE_NOT_REACHED',
        `No coupon available yet: one is earned every ${config.nthOrder} orders`,
        { ordersPlaced: status.ordersPlaced, nthOrder: config.nthOrder, ordersUntilNextMilestone: status.ordersUntilNextMilestone },
      );
    }
    if (status.latestMilestoneRewarded) {
      const existing = db
        .prepare('SELECT code FROM coupons WHERE milestone >= ? ORDER BY milestone LIMIT 1')
        .pluck()
        .get(status.latestMilestone) as string;
      throw new AppError('MILESTONE_ALREADY_REWARDED', `Milestone ${status.latestMilestone} already has a coupon`, {
        milestone: status.latestMilestone,
        couponCode: existing,
        ordersPlaced: status.ordersPlaced,
        ordersUntilNextMilestone: status.ordersUntilNextMilestone,
      });
    }

    const code = generateCode(config.discountPercent);
    db.prepare('INSERT INTO coupons (code, milestone, discount_percent, created_at) VALUES (?, ?, ?, ?)').run(
      code,
      status.latestMilestone,
      config.discountPercent,
      new Date().toISOString(),
    );
    const row = findCouponRow(db, code);
    invariant(row, 'coupon just inserted is missing');
    return toCouponView(row);
  });
}
