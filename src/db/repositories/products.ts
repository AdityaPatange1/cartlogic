/**
 * Product repository: all SQL for the `products` table.
 */
import type { DB } from '../index.ts';
import type { Product } from '../../models/index.ts';

/** Column list that maps `products` rows straight onto the {@link Product} model. */
const COLUMNS = 'id, name, price_cents AS priceCents, inventory';

/**
 * Create the product repository for a connection. Statements are prepared once, up front.
 *
 * @param db - Open, migrated connection.
 * @returns Product data-access operations.
 */
export function productRepository(db: DB) {
  const list = db.prepare(`SELECT ${COLUMNS} FROM products ORDER BY id`);
  const findById = db.prepare(`SELECT ${COLUMNS} FROM products WHERE id = ?`);
  const update = db.prepare(
    `UPDATE products
        SET price_cents = COALESCE(@priceCents, price_cents),
            inventory   = COALESCE(@inventory, inventory),
            updated_at  = @now
      WHERE id = @id`,
  );
  const decrement = db.prepare(
    'UPDATE products SET inventory = inventory - @quantity, updated_at = @now WHERE id = @id AND inventory >= @quantity',
  );

  return {
    /**
     * List the whole catalogue.
     *
     * @returns Every product, ordered by id.
     */
    list: (): Product[] => list.all() as Product[],

    /**
     * Find one product.
     *
     * @param id - Product id (slug).
     * @returns The product, or `undefined` when none has this id.
     */
    findById: (id: string): Product | undefined => findById.get(id) as Product | undefined,

    /**
     * Set the price and/or absolute inventory. Omitted fields are unchanged, and `updated_at` is
     * bumped. Does nothing if the product doesn't exist (callers check existence first).
     *
     * @param id - Product id (slug).
     * @param changes - Fields to set.
     * @param changes.priceCents - New unit price in integer cents, or `undefined` to keep it.
     * @param changes.inventory - New absolute inventory, or `undefined` to keep it.
     * @param now - Timestamp for `updated_at` (ISO-8601).
     */
    update(id: string, changes: { priceCents?: number | undefined; inventory?: number | undefined }, now: string): void {
      update.run({ id, priceCents: changes.priceCents ?? null, inventory: changes.inventory ?? null, now });
    },

    /**
     * Conditionally take `quantity` units in a single statement
     * (`UPDATE … WHERE inventory >= quantity`), so the check and the write can't be separated by
     * another writer. This is the repository half of invariant I1.
     *
     * @param id - Product id (slug).
     * @param quantity - Units to take (positive).
     * @param now - Timestamp for `updated_at` (ISO-8601).
     * @returns `true` if the stock was taken, or `false` (with nothing changed) if fewer than `quantity` units remained.
     */
    decrementInventory: (id: string, quantity: number, now: string): boolean =>
      decrement.run({ id, quantity, now }).changes === 1,
  };
}

/** The product repository's interface, as exposed on the DataStore. */
export type ProductRepository = ReturnType<typeof productRepository>;
