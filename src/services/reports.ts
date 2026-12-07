/**
 * Report service: the administrator's sales summary.
 *
 * Business rules owned here:
 * - **Derived, never stored.** Every figure is aggregated from persisted orders, their line
 *   snapshots and coupons at request time. Nothing is cached or incremented elsewhere, so there is
 *   nothing that can drift.
 * - **Consistent snapshot.** All queries run in one read unit of work, so the figures describe a
 *   single point in time even while checkouts commit concurrently.
 * - **Reconciles** with `GET /admin/orders` and `GET /admin/coupons`, and checks its own identities
 *   before answering.
 * - **Read-only** (invariant I9). Repeated requests never change state. In particular, a reachable
 *   milestone is *reported* (`rewards.eligibleForGeneration`), never auto-generated.
 */
import type { SalesReport } from '../api/responses.ts';
import type { CouponConfig } from '../config.ts';
import type { DataStore } from '../db/store.ts';
import { invariant } from '../errors.ts';
import { CURRENCY } from '../money.ts';
import { rewardsStatus } from './coupons.ts';

/**
 * Build the admin sales summary (`GET /admin/report`).
 *
 * Contents:
 * - `products`: every product with units sold and gross revenue from order line snapshots
 *   (zero for unsold products).
 * - `revenue`: gross (Σ subtotals), discounts (Σ discounts) and net (Σ totals), in integer cents.
 * - `coupons`: generated, available and redeemed counts.
 * - `totalOrders` and `rewards`: milestone progress and whether a coupon can be generated now.
 *
 * Before returning, two identities are asserted: Σ product gross = Σ order subtotals, and
 * gross − discounts = net. A mismatch means a bug and surfaces as a 500, never as a silently
 * wrong number.
 *
 * @param store - Data store to read from. Only reads are issued.
 * @param config - Milestone configuration, used for the `rewards` section.
 * @returns The report, timestamped with `generatedAt`.
 * @throws Error When a reconciliation identity fails (an internal bug, which the client sees as a 500).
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
