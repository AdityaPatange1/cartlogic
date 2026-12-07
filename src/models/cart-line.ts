/**
 * One product in a cart, joined with the product's current name, price and stock.
 *
 * Only `productId` and `quantity` are stored (`cart_items`); the rest is read live. Compare
 * OrderItem, which freezes those values at checkout. One line per product per cart, and adding
 * a product twice is refused rather than incremented. Quantity may exceed stock, since nothing is
 * reserved; checkout then rejects the cart.
 */
export interface CartLine {
  /** The product. */
  productId: string;
  /** Current product name. */
  name: string;
  /** Current unit price in cents; what checkout will charge. */
  priceCents: number;
  /** Current stock. */
  inventory: number;
  /** Units wanted (1–1000). */
  quantity: number;
}
