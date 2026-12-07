/**
 * CartLine: one product in a cart, together with that product's *current* catalogue data.
 *
 * Purpose
 *   The working unit for cart views and checkout. It joins what the customer asked for (`quantity`)
 *   with what the product is right now (`name`, `priceCents`, `inventory`), so callers can price the
 *   line and check stock without a second lookup.
 *
 * Shape and origin
 *   A read model. The only persisted fields are `productId` and `quantity` (table `cart_items`).
 *   `name`, `priceCents` and `inventory` are joined live from `products` each time the line is
 *   read. A CartLine is therefore a snapshot of "now", not something stored. Contrast OrderItem,
 *   which freezes these values at checkout.
 *
 * Invariants
 *   - At most one line per product per cart (`PRIMARY KEY (cart_id, product_id)`). Adding a
 *     product that is already present is rejected (ITEM_ALREADY_IN_CART) rather than incremented,
 *     so a retried add cannot double the quantity.
 *   - `quantity >= 1` (`CHECK (quantity > 0)`). The API further limits it to 1..1000 per line.
 *     Removing a product deletes the line; quantity is never set to zero.
 *   - `quantity` may exceed `inventory`. Carts don't reserve stock, so a line can become
 *     unfulfillable after it was added. The cart view flags this (`inStock: false`), and checkout
 *     rejects the whole cart with INSUFFICIENT_INVENTORY.
 *
 * Line total = `priceCents × quantity` (integer cents), computed by the service layer. Never stored.
 */
export interface CartLine {
  /** The product in this line (FK to `products.id`). */
  productId: string;

  /** The product's current display name (live from `products.name`). */
  name: string;

  /**
   * The product's current unit price in integer cents (live from `products.price_cents`). This is
   * the price checkout will charge. Prices are not locked when the line is added.
   */
  priceCents: number;

  /** Units of the product currently in stock (live from `products.inventory`). Used for stock checks. */
  inventory: number;

  /** Units the customer wants. A positive integer (1..1000 via the API). */
  quantity: number;
}
