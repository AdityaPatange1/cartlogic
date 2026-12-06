import { writeTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { AppError } from '../errors.ts';

export interface ProductRow {
  id: string;
  name: string;
  price_cents: number;
  inventory: number;
}

export interface Product {
  id: string;
  name: string;
  priceCents: number;
  inventory: number;
}

export function toProduct(row: ProductRow): Product {
  return { id: row.id, name: row.name, priceCents: row.price_cents, inventory: row.inventory };
}

export function findProductRow(db: DB, productId: string): ProductRow | undefined {
  return db.prepare('SELECT id, name, price_cents, inventory FROM products WHERE id = ?').get(productId) as
    | ProductRow
    | undefined;
}

export function requireProductRow(db: DB, productId: string): ProductRow {
  const row = findProductRow(db, productId);
  if (!row) throw new AppError('PRODUCT_NOT_FOUND', `Product ${productId} does not exist`, { productId });
  return row;
}

export function listProducts(db: DB): Product[] {
  const rows = db.prepare('SELECT id, name, price_cents, inventory FROM products ORDER BY id').all() as ProductRow[];
  return rows.map(toProduct);
}

export function getProduct(db: DB, productId: string): Product {
  return toProduct(requireProductRow(db, productId));
}

export interface ProductUpdate {
  priceCents?: number | undefined;
  inventory?: number | undefined;
}

/**
 * Admin: change a product's current price and/or set its absolute inventory. Existing orders are
 * unaffected because they snapshot prices. Open carts pick up the new price, which is what
 * checkout will charge.
 */
export function updateProduct(db: DB, productId: string, update: ProductUpdate): Product {
  return writeTransaction(db, () => {
    requireProductRow(db, productId);
    db.prepare(
      `UPDATE products
          SET price_cents = COALESCE(@priceCents, price_cents),
              inventory   = COALESCE(@inventory, inventory),
              updated_at  = @now
        WHERE id = @productId`,
    ).run({
      productId,
      priceCents: update.priceCents ?? null,
      inventory: update.inventory ?? null,
      now: new Date().toISOString(),
    });
    return toProduct(requireProductRow(db, productId));
  });
}
