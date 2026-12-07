/**
 * Catalogue reads and the admin price/stock update.
 * Price changes apply to open carts immediately; placed orders keep the price they charged.
 */
import type { ProductView } from "../api/responses.ts";
import type { Product } from "../models/index.ts";
import type { DataStore } from "../db/store.ts";
import { AppError } from "../errors.ts";

export type { ProductView };

/**
 * Map a product to its API shape.
 *
 * @param p - The product.
 * @returns The API view.
 */
function toProductView(p: Product): ProductView {
  return {
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    inventory: p.inventory,
  };
}

/**
 * Load a product or fail with a 404.
 *
 * @param store - Data store.
 * @param productId - Product slug, e.g. `classic-tee`.
 * @returns The product.
 * @throws AppError PRODUCT_NOT_FOUND (404).
 */
export function requireProduct(store: DataStore, productId: string): Product {
  const product = store.products.findById(productId);
  if (!product)
    throw new AppError(
      "PRODUCT_NOT_FOUND",
      `Product ${productId} does not exist`,
      { productId },
    );
  return product;
}

/**
 * List the catalogue (`GET /products`).
 *
 * @param store - Data store.
 * @returns All products, ordered by id.
 */
export function listProducts(store: DataStore): ProductView[] {
  return store.products.list().map(toProductView);
}

/**
 * Get one product (`GET /products/:productId`).
 *
 * @param store - Data store.
 * @param productId - Product slug.
 * @returns The product.
 * @throws AppError PRODUCT_NOT_FOUND (404).
 */
export function getProduct(store: DataStore, productId: string): ProductView {
  return toProductView(requireProduct(store, productId));
}

/** Fields an admin may change. Omitted fields stay as they are. */
export interface ProductUpdate {
  /** New unit price in cents. */
  priceCents?: number | undefined;
  /** New absolute stock level (not a delta). */
  inventory?: number | undefined;
}

/**
 * Change a product's price and/or stock (`PATCH /admin/products/:productId`).
 * Lowering stock below what open carts want is fine: those checkouts will fail, not oversell.
 *
 * @param store - Data store.
 * @param productId - Product slug.
 * @param update - Fields to change.
 * @returns The updated product.
 * @throws AppError PRODUCT_NOT_FOUND (404).
 */
export function updateProduct(
  store: DataStore,
  productId: string,
  update: ProductUpdate,
): ProductView {
  return store.write(() => {
    requireProduct(store, productId);
    store.products.update(productId, update, new Date().toISOString());
    return toProductView(requireProduct(store, productId));
  });
}
