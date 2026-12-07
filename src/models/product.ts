/**
 * A catalogue product: its current price and how many can still be sold.
 *
 * Price is live: carts show it and checkout charges it. Orders copy name and price at checkout,
 * so later edits here never change an order. Stock never goes negative: checkout takes it with a
 * conditional update, and `CHECK (inventory >= 0)` backs that up.
 *
 * Table: `products`. Seeded by migration; admins can change price and stock.
 */
export interface Product {
  /** Readable slug, e.g. `classic-tee`. */
  id: string;
  /** Display name. */
  name: string;
  /** Current unit price in cents. */
  priceCents: number;
  /** Units left to sell. Never negative. */
  inventory: number;
}
