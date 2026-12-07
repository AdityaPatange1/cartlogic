/**
 * ProductSales: how much of one product has been sold, aggregated for the admin sales report.
 *
 * Purpose
 *   Answers "successfully purchased quantity by product" and the gross revenue each product
 *   contributed.
 *
 * Shape and origin
 *   A read-only aggregate, computed on demand and never stored. One row per catalogue product,
 *   including products that never sold (zero values): `products LEFT JOIN order_items`, grouped by
 *   product. Because it sums OrderItem snapshots, it reflects the prices actually charged, not
 *   current catalogue prices.
 *
 * Invariants
 *   - Σ `grossRevenueCents` over all products equals OrderTotals.grossCents (Σ order subtotals).
 *     The report service asserts this identity on every request.
 *   - Computed inside the same read transaction as the other report aggregates, so all figures
 *     come from one consistent snapshot.
 */
export interface ProductSales {
  /** The product (`products.id`). */
  productId: string;

  /** The product's *current* catalogue name, for display. Historic names live on OrderItem. */
  name: string;

  /** Σ OrderItem.quantity for this product across all placed orders. `>= 0`. */
  quantitySold: number;

  /** Σ OrderItem.lineTotalCents for this product, in integer cents, before order-level discounts. `>= 0`. */
  grossRevenueCents: number;
}
