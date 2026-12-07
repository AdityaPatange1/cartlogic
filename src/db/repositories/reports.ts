import type { DB } from '../index.ts';
import type { CouponCountsRecord, OrderTotalsRecord, ProductSalesRecord } from '../records.ts';

/** Read-only aggregate queries for reporting. Run them inside one read transaction for a consistent snapshot. */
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
    /** Every product with units sold and gross revenue from order line snapshots (zero if unsold). */
    productSales: (): ProductSalesRecord[] => productSales.all() as ProductSalesRecord[],
    orderTotals: (): OrderTotalsRecord => orderTotals.get() as OrderTotalsRecord,
    couponCounts: (): CouponCountsRecord => couponCounts.get() as CouponCountsRecord,
  };
}

export type ReportRepository = ReturnType<typeof reportRepository>;
