/**
 * One purchased line of an order, copied at checkout and never changed.
 *
 * Keeping the name and the price actually charged here means an order always explains itself,
 * even after the product is renamed or repriced. `lineTotalCents = unitPriceCents × quantity`
 * (DB CHECK). Table: `order_items`.
 */
export interface OrderItem {
  /** The product bought. */
  productId: string;
  /** Product name at the time of purchase. */
  productName: string;
  /** Price charged per unit, in cents. */
  unitPriceCents: number;
  /** Units bought. */
  quantity: number;
  /** `unitPriceCents × quantity`, in cents. */
  lineTotalCents: number;
}
