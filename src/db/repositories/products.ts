/**
 * SQL for `products`.
 */
import type { DB } from "../index.ts";
import type { Product } from "../../models/index.ts";

/** Columns mapped onto the Product model. */
const COLUMNS = "id, name, price_cents AS priceCents, inventory";

/**
 * Create the product repository.
 *
 * @param db - The connection.
 * @returns Product queries.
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
    "UPDATE products SET inventory = inventory - @quantity, updated_at = @now WHERE id = @id AND inventory >= @quantity",
  );

  return {
    /**
     * All products.
     *
     * @returns Products ordered by id.
     */
    list: (): Product[] => list.all() as Product[],

    /**
     * One product.
     *
     * @param id - Product slug.
     * @returns The product, or undefined.
     */
    findById: (id: string): Product | undefined =>
      findById.get(id) as Product | undefined,

    /**
     * Set price and/or stock; omitted fields are left alone.
     *
     * @param id - Product slug.
     * @param changes - Fields to set.
     * @param changes.priceCents - New price in cents.
     * @param changes.inventory - New absolute stock.
     * @param now - Timestamp for `updated_at`.
     */
    update(
      id: string,
      changes: {
        priceCents?: number | undefined;
        inventory?: number | undefined;
      },
      now: string,
    ): void {
      update.run({
        id,
        priceCents: changes.priceCents ?? null,
        inventory: changes.inventory ?? null,
        now,
      });
    },

    /**
     * Take stock only if enough is left, in one statement so nothing can sneak in between.
     *
     * @param id - Product slug.
     * @param quantity - Units to take.
     * @param now - Timestamp for `updated_at`.
     * @returns False (and no change) if there wasn't enough.
     */
    decrementInventory: (id: string, quantity: number, now: string): boolean =>
      decrement.run({ id, quantity, now }).changes === 1,
  };
}

/** The product repository's API. */
export type ProductRepository = ReturnType<typeof productRepository>;
