/**
 * Report row: how much of one product has sold. Computed on demand, never stored.
 * Built from order lines, so it reflects prices actually charged. Unsold products appear with zeros.
 */
export interface ProductSales {
  /** The product. */
  productId: string;
  /** Current product name. */
  name: string;
  /** Units sold across all orders. */
  quantitySold: number;
  /** Sum of its line totals, in cents, before discounts. */
  grossRevenueCents: number;
}
