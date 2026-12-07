/**
 * Product: an item in the store's catalogue.
 *
 * Purpose
 *   The single source of truth for what can be bought, its *current* price and how many units can
 *   still be sold. Carts read it live (prices are not locked when an item is added), and checkout
 *   charges `priceCents` as it stands at the moment the order is placed.
 *
 * Lifecycle
 *   - Created by the seed migration (`migrations/002_seed_products.sql`). There is no
 *     create/delete API.
 *   - `priceCents` and `inventory` may be changed by an administrator
 *     (`PATCH /admin/products/:productId`).
 *   - `inventory` is decremented by checkout, atomically and conditionally (see below).
 *
 * Invariants
 *   - I1, never oversell: `inventory >= 0` at all times. Checkout re-checks stock inside its write
 *     transaction, then takes stock with a conditional decrement
 *     (`UPDATE … WHERE inventory >= quantity`, `ProductRepository.decrementInventory`). The schema's
 *     `CHECK (inventory >= 0)` is the final backstop.
 *   - Orders never depend on this model after checkout: they snapshot the name and price into
 *     `OrderItem`, so later edits here cannot change what an order says.
 *
 * Persistence: table `products`.
 */
export interface Product {
  /**
   * Stable, human-readable identifier (a slug such as `classic-tee`). Primary key, used in URLs
   * and request bodies.
   */
  id: string;

  /** Display name. Non-empty (`CHECK (length(name) > 0)`). Copied into each OrderItem at checkout. */
  name: string;

  /**
   * Current unit price in integer minor units (cents). Never a float. `>= 0`
   * (`CHECK (price_cents >= 0)`). This is the price an open cart displays and that checkout charges.
   */
  priceCents: number;

  /**
   * Units currently available to sell. `>= 0` (`CHECK (inventory >= 0)`). Carts do not reserve
   * stock, so this can drop below what an open cart asks for. Checkout then rejects that cart with
   * INSUFFICIENT_INVENTORY rather than overselling.
   */
  inventory: number;
}
