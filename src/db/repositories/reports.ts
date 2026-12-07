/**
 * Read-only SQL for the sales report.
 */
import type { DB } from "../index.ts";
import type {
  CouponCounts,
  OrderTotals,
  ProductSales,
} from "../../models/index.ts";

/**
 * Create the report repository. Run its queries inside one `store.read` for a consistent snapshot.
 *
 * @param db - The connection.
 * @returns Report queries.
 */
export function reportRepository(db: DB) {
  const productSales = db.prepare(
    `SELECT p.id AS productId, p.name AS name,
            COALESCE(SUM(oi.quantity), 0)         AS quantitySold,
            COALESCE(SUM(oi.line_total_cents), 0) AS grossRevenueCents
       FROM products p
       LEFT JOIN order_items oi ON oi.product_id = p.id
      GROUP BY p.id
      ORDER BY p.id`,
  );
  const orderTotals = db.prepare(
    `SELECT COUNT(*)                         AS orderCount,
            COALESCE(SUM(subtotal_cents), 0) AS grossCents,
            COALESCE(SUM(discount_cents), 0) AS discountCents,
            COALESCE(SUM(total_cents), 0)    AS netCents
       FROM orders`,
  );
  const couponCounts = db.prepare(
    `SELECT COUNT(*) AS generated,
            COALESCE(SUM(CASE WHEN redeemed_order_id IS NULL THEN 1 ELSE 0 END), 0) AS available,
            COALESCE(SUM(CASE WHEN redeemed_order_id IS NULL THEN 0 ELSE 1 END), 0) AS redeemed,
            COALESCE(SUM(CASE WHEN kind = 'milestone' THEN 1 ELSE 0 END), 0)        AS milestoneGenerated,
            COALESCE(SUM(CASE WHEN kind = 'manual' THEN 1 ELSE 0 END), 0)           AS manualGenerated
       FROM coupons`,
  );

  return {
    /**
     * Units sold and gross revenue per product, from order lines.
     *
     * @returns One row per product (zeros if unsold).
     */
    productSales: (): ProductSales[] => productSales.all() as ProductSales[],

    /**
     * Order count and revenue sums.
     *
     * @returns Count, gross, discounts and net.
     */
    orderTotals: (): OrderTotals => orderTotals.get() as OrderTotals,

    /**
     * Coupon counts by status and by kind.
     *
     * @returns Generated, available, redeemed, and generated per kind.
     */
    couponCounts: (): CouponCounts => couponCounts.get() as CouponCounts,
  };
}

/** The report repository's API. */
export type ReportRepository = ReturnType<typeof reportRepository>;
