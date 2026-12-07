/**
 * SQL for `coupons`.
 */
import type { DB } from "../index.ts";
import type { Coupon } from "../../models/index.ts";

/** Columns mapped onto the Coupon model. */
const COLUMNS = `code, kind, milestone, discount_percent AS discountPercent, created_at AS createdAt,
  redeemed_order_id AS redeemedOrderId, redeemed_at AS redeemedAt`;

/**
 * Create the coupon repository.
 *
 * @param db - The connection.
 * @returns Coupon queries.
 */
export function couponRepository(db: DB) {
  const findByCode = db.prepare(
    `SELECT ${COLUMNS} FROM coupons WHERE code = ?`,
  );
  const list = db.prepare(
    `SELECT ${COLUMNS} FROM coupons ORDER BY created_at, code`,
  );
  const firstAtOrAfter = db
    .prepare(
      "SELECT code FROM coupons WHERE milestone >= ? ORDER BY milestone LIMIT 1",
    )
    .pluck();
  const insert = db.prepare(
    `INSERT INTO coupons (code, kind, milestone, discount_percent, created_at)
     VALUES (@code, @kind, @milestone, @discountPercent, @createdAt)`,
  );
  const claim = db.prepare(
    "UPDATE coupons SET redeemed_order_id = @orderId, redeemed_at = @now WHERE code = @code AND redeemed_order_id IS NULL",
  );

  return {
    /**
     * Find a coupon by its (already upper-cased) code.
     *
     * @param code - Coupon code.
     * @returns The coupon, or undefined.
     */
    findByCode: (code: string): Coupon | undefined =>
      findByCode.get(code) as Coupon | undefined,

    /**
     * All coupons.
     *
     * @returns Coupons, oldest first.
     */
    list: (): Coupon[] => list.all() as Coupon[],

    /**
     * The first coupon issued for this milestone or a later one. Manual coupons never match.
     *
     * @param milestone - Order-count milestone.
     * @returns Its code, or undefined if none.
     */
    firstCodeAtOrAfterMilestone: (milestone: number): string | undefined =>
      firstAtOrAfter.get(milestone) as string | undefined,

    /**
     * Save a new, unused coupon.
     *
     * @param coupon - The coupon's generation fields.
     */
    insert(
      coupon: Pick<
        Coupon,
        "code" | "kind" | "milestone" | "discountPercent" | "createdAt"
      >,
    ): void {
      insert.run(coupon);
    },

    /**
     * Mark the coupon used by an order, but only if it's still unused. One statement, so two
     * checkouts can't both win.
     *
     * @param code - Coupon code.
     * @param orderId - The order using it.
     * @param now - Timestamp.
     * @returns False (and no change) if it was already used.
     */
    claim: (code: string, orderId: string, now: string): boolean =>
      claim.run({ code, orderId, now }).changes === 1,
  };
}

/** The coupon repository's API. */
export type CouponRepository = ReturnType<typeof couponRepository>;
