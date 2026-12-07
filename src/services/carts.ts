/**
 * Cart service: creating carts, viewing them with live prices, and managing their lines.
 *
 * Business rules owned here:
 * - **Live pricing.** A cart stores no prices. Every view prices each line at the product's
 *   *current* price, which is exactly what checkout will charge (no price locking).
 * - **No stock reservation.** Adds and quantity changes are checked against current stock as a
 *   fast, advisory signal (`INSUFFICIENT_INVENTORY`). Only checkout's check, inside the write lock,
 *   is authoritative. The view flags lines that stock no longer covers (`inStock: false`).
 * - **Retry-safe mutations.** Adding a product that's already present is rejected
 *   (`ITEM_ALREADY_IN_CART`) instead of incrementing. Quantity updates are absolute. Together this
 *   means a retried request can never silently double a quantity.
 * - **Closed after checkout.** A `checked_out` cart rejects every mutation with
 *   `CART_ALREADY_CHECKED_OUT`, pointing at its order.
 *
 * Every mutation runs as one write unit of work, so its checks and writes are atomic with respect
 * to concurrent requests, including checkout of the same cart.
 */
import { randomUUID } from 'node:crypto';
import type { CartView } from '../api/responses.ts';
import type { Cart } from '../models/index.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';
import { CURRENCY, lineTotal, sumCents } from '../money.ts';
import { requireProduct } from './products.ts';

/**
 * Load a cart or fail with a client-facing error. Shared with the checkout service.
 *
 * @param store - Data store to read from. Call inside a unit of work when the result feeds a write.
 * @param cartId - Cart id (UUID).
 * @returns The cart, in either status.
 * @throws AppError `CART_NOT_FOUND` (404) when no cart has this id.
 */
export function requireCart(store: DataStore, cartId: string): Cart {
  const cart = store.carts.findById(cartId);
  if (!cart) throw new AppError('CART_NOT_FOUND', `Cart ${cartId} does not exist`, { cartId });
  return cart;
}

/**
 * Build the API view of a cart from its lines and the products' *current* catalogue data.
 *
 * Line totals and the subtotal are computed here with integer-cent arithmetic and are never stored.
 * For a checked-out cart, `orderId` links to the order it produced.
 *
 * @param store - Data store to read lines (and, for closed carts, the order) from.
 * @param cart - The cart to render.
 * @returns The `Cart` response body as documented in the OpenAPI spec.
 */
function buildView(store: DataStore, cart: Cart): CartView {
  const items = store.carts.lines(cart.id).map((l) => ({
    productId: l.productId,
    name: l.name,
    unitPriceCents: l.priceCents,
    quantity: l.quantity,
    lineTotalCents: lineTotal(l.priceCents, l.quantity),
    availableInventory: l.inventory,
    inStock: l.quantity <= l.inventory,
  }));
  return {
    id: cart.id,
    status: cart.status,
    orderId: cart.status === 'checked_out' ? (store.orders.findByCartId(cart.id)?.id ?? null) : null,
    currency: CURRENCY,
    items,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    subtotalCents: sumCents(items.map((i) => i.lineTotalCents)),
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

/**
 * Load a cart that may still be changed.
 *
 * @param store - Data store to read from (call inside the mutation's unit of work).
 * @param cartId - Cart id (UUID).
 * @returns The cart, guaranteed to be `open`.
 * @throws AppError `CART_NOT_FOUND` (404) when no cart has this id.
 * @throws AppError `CART_ALREADY_CHECKED_OUT` (409) when the cart is closed. `details.orderId` is its order.
 */
function requireOpenCart(store: DataStore, cartId: string): Cart {
  const cart = requireCart(store, cartId);
  if (cart.status !== 'open') {
    throw new AppError('CART_ALREADY_CHECKED_OUT', 'Cart has already been checked out and can no longer change', {
      cartId,
      orderId: store.orders.findByCartId(cartId)?.id ?? null,
    });
  }
  return cart;
}

/**
 * Fail fast when the requested quantity exceeds current stock.
 *
 * This is advisory only: carts don't reserve inventory, so stock can still change before checkout,
 * which re-validates inside its own transaction.
 *
 * @param productId - Product being added or updated (used in the error details).
 * @param requested - Quantity the customer asked for.
 * @param available - The product's current inventory.
 * @throws AppError `INSUFFICIENT_INVENTORY` (409) when `requested > available`, with the shortfall in `details.items`.
 */
function assertStockCovers(productId: string, requested: number, available: number): void {
  if (requested > available) {
    throw new AppError('INSUFFICIENT_INVENTORY', `Only ${available} unit(s) of ${productId} available`, {
      items: [{ productId, requested, available }],
    });
  }
}

/**
 * Create an empty, open cart (`POST /carts`).
 *
 * The id is a random UUID, so it can't be guessed and works as a capability for the cart. A retried
 * create makes another empty cart, which is harmless.
 *
 * @param store - Data store to write to.
 * @returns The new cart's view: no items, subtotal 0.
 */
export function createCart(store: DataStore): CartView {
  const now = new Date().toISOString();
  const cart: Cart = { id: randomUUID(), status: 'open', createdAt: now, updatedAt: now };
  store.carts.insert(cart);
  return buildView(store, cart);
}

/**
 * View a cart (`GET /carts/:cartId`) with live prices, line totals, subtotal and stock flags.
 *
 * @param store - Data store to read from.
 * @param cartId - Cart id (UUID).
 * @returns The cart view. For a checked-out cart, `orderId` names its order.
 * @throws AppError `CART_NOT_FOUND` (404) when no cart has this id.
 */
export function getCart(store: DataStore, cartId: string): CartView {
  return buildView(store, requireCart(store, cartId));
}

/**
 * Add a product that is not yet in the cart (`POST /carts/:cartId/items`).
 *
 * Adding a product that is already present is rejected rather than incremented, so a retried
 * request can't silently double the quantity. Use {@link updateItem} to change quantities.
 *
 * @param store - Data store to write to.
 * @param cartId - Cart id (UUID).
 * @param productId - Product to add.
 * @param quantity - Units wanted. The request layer guarantees an integer in 1..1000.
 * @returns The updated cart view.
 * @throws AppError `CART_NOT_FOUND` (404) or `CART_ALREADY_CHECKED_OUT` (409) for a missing or closed cart.
 * @throws AppError `PRODUCT_NOT_FOUND` (404) when the product doesn't exist.
 * @throws AppError `ITEM_ALREADY_IN_CART` (409) when the product is already in the cart. `details.quantity` is its current quantity.
 * @throws AppError `INSUFFICIENT_INVENTORY` (409) when `quantity` exceeds current stock.
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503).
 */
export function addItem(store: DataStore, cartId: string, productId: string, quantity: number): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    const product = requireProduct(store, productId);
    const existing = store.carts.itemQuantity(cartId, productId);
    if (existing !== undefined) {
      throw new AppError('ITEM_ALREADY_IN_CART', `${productId} is already in the cart; update its quantity instead`, {
        productId,
        quantity: existing,
      });
    }
    assertStockCovers(productId, quantity, product.inventory);
    const now = new Date().toISOString();
    store.carts.insertItem(cartId, productId, quantity, now);
    store.carts.touch(cartId, now);
    return getCart(store, cartId);
  });
}

/**
 * Set the quantity of a line already in the cart (`PATCH /carts/:cartId/items/:productId`).
 *
 * The quantity is absolute (set, not increment), so repeating the request has the same effect.
 *
 * @param store - Data store to write to.
 * @param cartId - Cart id (UUID).
 * @param productId - Product whose line to change.
 * @param quantity - New quantity. The request layer guarantees an integer in 1..1000.
 * @returns The updated cart view.
 * @throws AppError `CART_NOT_FOUND` (404) or `CART_ALREADY_CHECKED_OUT` (409) for a missing or closed cart.
 * @throws AppError `PRODUCT_NOT_FOUND` (404) when the product doesn't exist.
 * @throws AppError `INSUFFICIENT_INVENTORY` (409) when `quantity` exceeds current stock.
 * @throws AppError `CART_ITEM_NOT_FOUND` (404) when the product isn't in the cart.
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503).
 */
export function updateItem(store: DataStore, cartId: string, productId: string, quantity: number): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    const product = requireProduct(store, productId);
    assertStockCovers(productId, quantity, product.inventory);
    if (!store.carts.setItemQuantity(cartId, productId, quantity)) {
      throw new AppError('CART_ITEM_NOT_FOUND', `${productId} is not in the cart`, { productId });
    }
    store.carts.touch(cartId, new Date().toISOString());
    return getCart(store, cartId);
  });
}

/**
 * Remove a line from the cart (`DELETE /carts/:cartId/items/:productId`).
 *
 * @param store - Data store to write to.
 * @param cartId - Cart id (UUID).
 * @param productId - Product whose line to remove.
 * @returns The updated cart view.
 * @throws AppError `CART_NOT_FOUND` (404) or `CART_ALREADY_CHECKED_OUT` (409) for a missing or closed cart.
 * @throws AppError `CART_ITEM_NOT_FOUND` (404) when the product isn't in the cart (including a repeated delete).
 * @throws DatabaseBusyError When the write lock can't be acquired in time (mapped to 503).
 */
export function removeItem(store: DataStore, cartId: string, productId: string): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    if (!store.carts.deleteItem(cartId, productId)) {
      throw new AppError('CART_ITEM_NOT_FOUND', `${productId} is not in the cart`, { productId });
    }
    store.carts.touch(cartId, new Date().toISOString());
    return getCart(store, cartId);
  });
}
