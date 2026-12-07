import type { DB } from '../index.ts';
import type { ProductRecord } from '../records.ts';

const COLUMNS = 'id, name, price_cents AS priceCents, inventory';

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
    list: (): ProductRecord[] => list.all() as ProductRecord[],

    findById: (id: string): ProductRecord | undefined => findById.get(id) as ProductRecord | undefined,

    /** Set the price and/or absolute inventory; omitted fields are unchanged. */
    update(id: string, changes: { priceCents?: number | undefined; inventory?: number | undefined }, now: string): void {
      update.run({ id, priceCents: changes.priceCents ?? null, inventory: changes.inventory ?? null, now });
    },

    /**
     * Conditionally take `quantity` units. Returns false, changing nothing, when stock is
     * insufficient, so the check and the write are one atomic statement.
     */
    decrementInventory: (id: string, quantity: number, now: string): boolean =>
      decrement.run({ id, quantity, now }).changes === 1,
  };
}

export type ProductRepository = ReturnType<typeof productRepository>;
