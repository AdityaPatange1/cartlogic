import type { CouponConfig } from '../config.ts';
import { readTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { invariant } from '../errors.ts';
import { CURRENCY } from '../money.ts';
import { rewardsStatus, type RewardsStatus } from './coupons.ts';

export interface SalesReport {
  generatedAt: string;
  currency: string;
  totalOrders: number;
  products: { productId: string; name: string; quantitySold: number; grossRevenueCents: number }[];
  revenue: { grossCents: number; discountCents: number; netCents: number };
  coupons: { generated: number; available: number; redeemed: number };
  rewards: RewardsStatus;
}

/**
 * Admin sales summary. It is computed only from persisted orders, order line snapshots and coupons,
 * inside a single read transaction, so every figure comes from the same consistent snapshot and
 * the report reconciles with GET /admin/orders and GET /admin/coupons. It issues only SELECTs, so
 * repeated requests never mutate state.
 */
export function salesReport(db: DB, config: CouponConfig): SalesReport {
  return readTransaction(db, () => {
    const products = db
      .prepare(
        `SELECT p.id AS productId, p.name AS name,
                COALESCE(SUM(oi.quantity), 0)         AS quantitySold,
                COALESCE(SUM(oi.line_total_cents), 0) AS grossRevenueCents
           FROM products p
           LEFT JOIN order_items oi ON oi.product_id = p.id
          GROUP BY p.id
          ORDER BY p.id`,
      )
      .all() as SalesReport['products'];

    const totals = db
      .prepare(
        `SELECT COUNT(*)                         AS totalOrders,
                COALESCE(SUM(subtotal_cents), 0) AS grossCents,
                COALESCE(SUM(discount_cents), 0) AS discountCents,
                COALESCE(SUM(total_cents), 0)    AS netCents
           FROM orders`,
      )
      .get() as { totalOrders: number; grossCents: number; discountCents: number; netCents: number };

    const coupons = db
      .prepare(
        `SELECT COUNT(*)                                                  AS generated,
                COALESCE(SUM(CASE WHEN redeemed_order_id IS NULL THEN 1 ELSE 0 END), 0) AS available,
                COALESCE(SUM(CASE WHEN redeemed_order_id IS NULL THEN 0 ELSE 1 END), 0) AS redeemed
           FROM coupons`,
      )
      .get() as SalesReport['coupons'];

    // Self-checks: the report must reconcile internally; a mismatch is a bug, never a silent number.
    const lineGross = products.reduce((sum, p) => sum + p.grossRevenueCents, 0);
    invariant(lineGross === totals.grossCents, 'sum of order lines differs from sum of order subtotals');
    invariant(totals.grossCents - totals.discountCents === totals.netCents, 'gross - discounts != net');

    return {
      generatedAt: new Date().toISOString(),
      currency: CURRENCY,
      totalOrders: totals.totalOrders,
      products,
      revenue: { grossCents: totals.grossCents, discountCents: totals.discountCents, netCents: totals.netCents },
      coupons,
      rewards: rewardsStatus(db, config),
    };
  });
}
