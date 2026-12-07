import type { ProductView } from '../api/responses.ts';
import type { ProductRecord } from '../db/records.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';

export type { ProductView };

function toProductView(p: ProductRecord): ProductView {
  return { id: p.id, name: p.name, priceCents: p.priceCents, inventory: p.inventory };
}

export function requireProduct(store: DataStore, productId: string): ProductRecord {
  const product = store.products.findById(productId);
  if (!product) throw new AppError('PRODUCT_NOT_FOUND', `Product ${productId} does not exist`, { productId });
  return product;
}

export function listProducts(store: DataStore): ProductView[] {
  return store.products.list().map(toProductView);
}

export function getProduct(store: DataStore, productId: string): ProductView {
  return toProductView(requireProduct(store, productId));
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
export function updateProduct(store: DataStore, productId: string, update: ProductUpdate): ProductView {
  return store.write(() => {
    requireProduct(store, productId);
    store.products.update(productId, update, new Date().toISOString());
    return toProductView(requireProduct(store, productId));
  });
}
