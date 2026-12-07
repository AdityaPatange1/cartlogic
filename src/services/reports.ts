import type { SalesReport } from '../api/responses.ts';
import type { CouponConfig } from '../config.ts';
import type { DataStore } from '../db/store.ts';
import { invariant } from '../errors.ts';
import { CURRENCY } from '../money.ts';
import { rewardsStatus } from './coupons.ts';

/**
 * Admin sales summary, built only from persisted orders, order line snapshots and coupons, inside a
 * single read unit of work so every figure comes from the same consistent snapshot. The report
 * therefore reconciles with GET /admin/orders and GET /admin/coupons. It only reads, so repeated
 * requests never mutate state.
 */
export function salesReport(store: DataStore, config: CouponConfig): SalesReport {
  return store.read(() => {
    const products = store.reports.productSales();
    const totals = store.reports.orderTotals();
    const coupons = store.reports.couponCounts();

    // Self-checks: the report must reconcile internally; a mismatch is a bug, never a silent number.
    const lineGross = products.reduce((sum, p) => sum + p.grossRevenueCents, 0);
    invariant(lineGross === totals.grossCents, 'sum of order lines differs from sum of order subtotals');
    invariant(totals.grossCents - totals.discountCents === totals.netCents, 'gross - discounts != net');

    return {
      generatedAt: new Date().toISOString(),
      currency: CURRENCY,
      totalOrders: totals.orderCount,
      products: products.map((p) => ({
        productId: p.productId,
        name: p.name,
        quantitySold: p.quantitySold,
        grossRevenueCents: p.grossRevenueCents,
      })),
      revenue: { grossCents: totals.grossCents, discountCents: totals.discountCents, netCents: totals.netCents },
      coupons: { generated: coupons.generated, available: coupons.available, redeemed: coupons.redeemed },
      rewards: rewardsStatus(store, config),
    };
  });
}
