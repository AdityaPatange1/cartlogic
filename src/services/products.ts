/**
 * Product service: catalogue reads and the administrative price/stock update.
 *
 * Business rules owned here:
 * - A product that doesn't exist is reported as `PRODUCT_NOT_FOUND` (404), for both path ids and
 *   ids in request bodies.
 * - Price and inventory changes take effect immediately for open carts (prices are live) but never
 *   alter existing orders (orders snapshot what they charged).
 */
import type { ProductView } from '../api/responses.ts';
import type { Product } from '../models/index.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';

export type { ProductView };

/**
 * Map a domain {@link Product} to its API representation.
 *
 * @param p - The product model.
 * @returns The `Product` response body as documented in the OpenAPI spec.
 */
function toProductView(p: Product): ProductView {
  return { id: p.id, name: p.name, priceCents: p.priceCents, inventory: p.inventory };
}

/**
 * Load a product or fail with a client-facing error. Used by other services (carts, admin
 * updates) whenever a product id arrives from a request.
 *
 * @param store - Data store to read from. Call inside a unit of work when the result feeds a write.
 * @param productId - Product id (slug), e.g. `classic-tee`.
 * @returns The product, with its current price and inventory.
 * @throws AppError `PRODUCT_NOT_FOUND` (404) when no product has this id.
 */
export function requireProduct(store: DataStore, productId: string): Product {
  const product = store.products.findById(productId);
  if (!product) throw new AppError('PRODUCT_NOT_FOUND', `Product ${productId} does not exist`, { productId });
  return product;
}

/**
 * List the whole catalogue (`GET /products`).
 *
 * @param store - Data store to read from.
 * @returns Every product, ordered by id, with its current price and inventory.
 */
export function listProducts(store: DataStore): ProductView[] {
  return store.products.list().map(toProductView);
}

/**
 * Get one product (`GET /products/:productId`).
 *
 * @param store - Data store to read from.
 * @param productId - Product id (slug).
 * @returns The product's current state.
 * @throws AppError `PRODUCT_NOT_FOUND` (404) when no product has this id.
 */
export function getProduct(store: DataStore, productId: string): ProductView {
  return toProductView(requireProduct(store, productId));
}

/** Fields an administrator may change on a product. Omitted (or `undefined`) fields stay as they are. */
export interface ProductUpdate {
  /** New current unit price in integer cents (`>= 0`). Applies to open carts and all future checkouts. */
  priceCents?: number | undefined;
  /** New *absolute* inventory level (`>= 0`), not a delta. */
  inventory?: number | undefined;
}

/**
 * Admin: change a product's current price and/or set its absolute inventory
 * (`PATCH /admin/products/:productId`).
 *
 * Runs as one write unit of work, so the existence check, the update and the re-read are atomic
 * with respect to concurrent checkouts. Existing orders are unaffected because they snapshot prices.
 * Open carts show the new price, and checkout will charge it. Lowering inventory below what open
 * carts ask for is allowed: those carts are then rejected at checkout with
 * `INSUFFICIENT_INVENTORY`, never oversold.
 *
 * @param store - Data store to write to.
 * @param productId - Product id (slug).
 * @param update - The fields to change. The request layer guarantees at least one is present.
 * @returns The product as it is after the update.
 * @throws AppError `PRODUCT_NOT_FOUND` (404) when no product has this id.
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503).
 */
export function updateProduct(store: DataStore, productId: string, update: ProductUpdate): ProductView {
  return store.write(() => {
    requireProduct(store, productId);
    store.products.update(productId, update, new Date().toISOString());
    return toProductView(requireProduct(store, productId));
  });
}
