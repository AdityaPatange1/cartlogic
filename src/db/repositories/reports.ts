/**
 * Report repository: read-only aggregate SQL for the admin sales report.
 */
import type { DB } from '../index.ts';
import type { CouponCounts, OrderTotals, ProductSales } from '../../models/index.ts';

/**
 * Create the report repository for a connection. Statements are prepared once, up front. Every
 * query here is a SELECT. Run them inside one read unit of work (`store.read`) so they describe the
 * same snapshot.
 *
 * @param db - Open, migrated connection.
 * @returns Aggregate queries for the sales report.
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
            COALESCE(SUM(CASE WHEN redeemed_order_id IS NULL THEN 0 ELSE 1 END), 0) AS redeemed
       FROM coupons`,
  );

  return {
    /**
     * Units sold and gross revenue per product, summed from order line snapshots (the prices
     * actually charged).
     *
     * @returns One row per catalogue product, ordered by id, with zeros for products never sold.
     */
    productSales: (): ProductSales[] => productSales.all() as ProductSales[],

    /**
     * Store-wide order count and revenue sums.
     *
     * @returns Count, Σ subtotals (gross), Σ discounts and Σ totals (net), all zero when there are no orders.
     */
    orderTotals: (): OrderTotals => orderTotals.get() as OrderTotals,

    /**
     * Coupon counts by derived status.
     *
     * @returns Generated, available (unredeemed) and redeemed counts.
     */
    couponCounts: (): CouponCounts => couponCounts.get() as CouponCounts,
  };
}

/** The report repository's interface, as exposed on the DataStore. */
export type ReportRepository = ReturnType<typeof reportRepository>;
