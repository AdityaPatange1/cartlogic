import type { DB } from '../index.ts';
import type { Coupon } from '../../models/index.ts';

const COLUMNS = `code, milestone, discount_percent AS discountPercent, created_at AS createdAt,
  redeemed_order_id AS redeemedOrderId, redeemed_at AS redeemedAt`;

export function couponRepository(db: DB) {
  const findByCode = db.prepare(`SELECT ${COLUMNS} FROM coupons WHERE code = ?`);
  const list = db.prepare(`SELECT ${COLUMNS} FROM coupons ORDER BY milestone`);
  const firstAtOrAfter = db.prepare('SELECT code FROM coupons WHERE milestone >= ? ORDER BY milestone LIMIT 1').pluck();
  const insert = db.prepare(
    'INSERT INTO coupons (code, milestone, discount_percent, created_at) VALUES (@code, @milestone, @discountPercent, @createdAt)',
  );
  const claim = db.prepare(
    'UPDATE coupons SET redeemed_order_id = @orderId, redeemed_at = @now WHERE code = @code AND redeemed_order_id IS NULL',
  );

  return {
    /** Exact (already normalised) code lookup. */
    findByCode: (code: string): Coupon | undefined => findByCode.get(code) as Coupon | undefined,

    list: (): Coupon[] => list.all() as Coupon[],

    /** Code of the earliest coupon issued for `milestone` or any later milestone, if any. */
    firstCodeAtOrAfterMilestone: (milestone: number): string | undefined =>
      firstAtOrAfter.get(milestone) as string | undefined,

    /** Insert a newly generated (therefore unredeemed) coupon. Redemption fields start null. */
    insert(coupon: Pick<Coupon, 'code' | 'milestone' | 'discountPercent' | 'createdAt'>): void {
      insert.run(coupon);
    },

    /**
     * Mark the coupon redeemed by `orderId`, but only if nobody has redeemed it yet. Returns false,
     * changing nothing, otherwise, so check and claim are one atomic statement.
     */
    claim: (code: string, orderId: string, now: string): boolean => claim.run({ code, orderId, now }).changes === 1,
  };
}

export type CouponRepository = ReturnType<typeof couponRepository>;
