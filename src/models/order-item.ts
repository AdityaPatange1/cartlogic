/**
 * OrderItem: one purchased product within an Order, frozen at checkout.
 *
 * Purpose
 *   Makes every order self-explanatory forever. The product's name and the unit price actually
 *   charged are *copied* here when the order is placed, so the order can always show what was
 *   bought and how its total was reached, even if the product is later renamed, repriced or sold
 *   out.
 *
 * Lifecycle
 *   Written once, inside the checkout transaction, together with its Order. Never updated or
 *   deleted. There are no refunds or cancellations in scope.
 *
 * Invariants
 *   - I8, immutable snapshot: the service builds the API view only from these fields, never from
 *     the current Product.
 *   - `lineTotalCents = unitPriceCents × quantity` exactly, in integer cents
 *     (`CHECK (line_total_cents = unit_price_cents * quantity)`).
 *   - One item per product per order (`PRIMARY KEY (order_id, product_id)`), mirroring one
 *     CartLine per product.
 *   - Σ `lineTotalCents` over an order's items equals that order's `subtotalCents`. The sales
 *     report re-checks this identity across all orders.
 *
 * Persistence: table `order_items`, keyed by (`order_id`, `product_id`). The owning order id is
 * implied by the Order that contains this item, so it isn't repeated here.
 */
export interface OrderItem {
  /** The product that was bought (FK to `products.id`). Kept for reporting by product. */
  productId: string;

  /** The product's name at the moment of purchase (copied, not joined). */
  productName: string;

  /** Unit price charged, in integer cents: the product's price at the moment of checkout. `>= 0`. */
  unitPriceCents: number;

  /** Units bought. A positive integer (`CHECK (quantity > 0)`). */
  quantity: number;

  /** `unitPriceCents × quantity`, in integer cents. Stored so the order's arithmetic can be audited. */
  lineTotalCents: number;
}
