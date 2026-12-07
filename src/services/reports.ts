/**
 * The admin sales report. Read-only, computed fresh from orders and coupons every time.
 */
import type { SalesReport } from "../api/responses.ts";
import type { CouponConfig } from "../config.ts";
import type { DataStore } from "../db/store.ts";
import { invariant } from "../errors.ts";
import { CURRENCY } from "../money.ts";
import { rewardsStatus } from "./coupons.ts";

/**
 * Build the sales report (`GET /admin/report`).
 *
 * All figures come from one consistent snapshot, and the totals are cross-checked before
 * returning. A mismatch is a bug and surfaces as a 500.
 *
 * @param store - Data store.
 * @param config - n and x, for the rewards section.
 * @returns Sales per product, revenue, coupon counts and milestone progress.
 */
export function salesReport(
  store: DataStore,
  config: CouponConfig,
): SalesReport {
  return store.read(() => {
    const products = store.reports.productSales();
    const totals = store.reports.orderTotals();
    const coupons = store.reports.couponCounts();

    const lineGross = products.reduce((sum, p) => sum + p.grossRevenueCents, 0);
    invariant(
      lineGross === totals.grossCents,
      "sum of order lines differs from sum of order subtotals",
    );
    invariant(
      totals.grossCents - totals.discountCents === totals.netCents,
      "gross - discounts != net",
    );
    invariant(
      coupons.milestoneGenerated + coupons.manualGenerated ===
        coupons.generated,
      "coupon kinds do not add up to the total",
    );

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
      revenue: {
        grossCents: totals.grossCents,
        discountCents: totals.discountCents,
        netCents: totals.netCents,
      },
      coupons: {
        generated: coupons.generated,
        available: coupons.available,
        redeemed: coupons.redeemed,
        byKind: {
          milestone: coupons.milestoneGenerated,
          manual: coupons.manualGenerated,
        },
      },
      rewards: rewardsStatus(store, config),
    };
  });
}
