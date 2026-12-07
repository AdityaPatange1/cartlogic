/**
 * Coupon repository: all SQL for the `coupons` table.
 */
import type { DB } from '../index.ts';
import type { Coupon } from '../../models/index.ts';

/** Column list that maps `coupons` rows straight onto the {@link Coupon} model. */
const COLUMNS = `code, milestone, discount_percent AS discountPercent, created_at AS createdAt,
  redeemed_order_id AS redeemedOrderId, redeemed_at AS redeemedAt`;

/**
 * Create the coupon repository for a connection. Statements are prepared once, up front.
 *
 * @param db - Open, migrated connection.
 * @returns Coupon data-access operations.
 */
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
    /**
     * Find a coupon by its exact code. Callers normalise user input first (see `normalizeCouponCode`).
     *
     * @param code - Upper-case coupon code.
     * @returns The coupon, or `undefined` when no coupon has this code.
     */
    findByCode: (code: string): Coupon | undefined => findByCode.get(code) as Coupon | undefined,

    /**
     * List every coupon.
     *
     * @returns All coupons ordered by milestone.
     */
    list: (): Coupon[] => list.all() as Coupon[],

    /**
     * Find the earliest coupon issued for `milestone` or any later milestone. Used to decide whether
     * the latest milestone has already been rewarded.
     *
     * @param milestone - Order-count milestone (a multiple of n).
     * @returns That coupon's code, or `undefined` if no coupon exists at or after the milestone.
     */
    firstCodeAtOrAfterMilestone: (milestone: number): string | undefined =>
      firstAtOrAfter.get(milestone) as string | undefined,

    /**
     * Insert a newly generated (therefore unredeemed) coupon. Redemption fields start null.
     * `UNIQUE (milestone)` rejects a second coupon for the same milestone.
     *
     * @param coupon - The generation-time fields of the coupon.
     */
    insert(coupon: Pick<Coupon, 'code' | 'milestone' | 'discountPercent' | 'createdAt'>): void {
      insert.run(coupon);
    },

    /**
     * Mark the coupon redeemed by `orderId`, but only if nobody has redeemed it yet
     * (`… WHERE redeemed_order_id IS NULL`), as one statement, so check and claim can't be
     * separated by another writer. This is the repository half of invariant I4. Call it inside the
     * checkout unit of work, so a failed checkout rolls the claim back (I5).
     *
     * @param code - Upper-case coupon code.
     * @param orderId - The order redeeming the coupon (must already be inserted).
     * @param now - Redemption timestamp (ISO-8601).
     * @returns `true` if this call claimed the coupon, or `false` (with nothing changed) if it was already redeemed or doesn't exist.
     */
    claim: (code: string, orderId: string, now: string): boolean => claim.run({ code, orderId, now }).changes === 1,
  };
}

/** The coupon repository's interface, as exposed on the DataStore. */
export type CouponRepository = ReturnType<typeof couponRepository>;
