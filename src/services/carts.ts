/**
 * Carts and their lines.
 *
 * - Prices are live: a cart always shows what checkout would charge right now.
 * - Stock isn't reserved. Adds are checked against current stock as an early warning;
 *   checkout makes the real decision.
 * - Adds never increment and updates are absolute, so retries can't double a quantity.
 * - A checked-out cart can't change.
 */
import { randomUUID } from "node:crypto";
import type { CartView } from "../api/responses.ts";
import type { Cart } from "../models/index.ts";
import type { DataStore } from "../db/store.ts";
import { AppError } from "../errors.ts";
import { CURRENCY, lineTotal, sumCents } from "../money.ts";
import { requireProduct } from "./products.ts";

/**
 * Load a cart or fail with a 404.
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @returns The cart.
 * @throws AppError CART_NOT_FOUND (404).
 */
export function requireCart(store: DataStore, cartId: string): Cart {
  const cart = store.carts.findById(cartId);
  if (!cart)
    throw new AppError("CART_NOT_FOUND", `Cart ${cartId} does not exist`, {
      cartId,
    });
  return cart;
}

/**
 * Price a cart at current prices and map it to its API shape.
 *
 * @param store - Data store.
 * @param cart - The cart.
 * @returns The API view, with line totals and subtotal.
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
    orderId:
      cart.status === "checked_out"
        ? (store.orders.findByCartId(cart.id)?.id ?? null)
        : null,
    currency: CURRENCY,
    items,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    subtotalCents: sumCents(items.map((i) => i.lineTotalCents)),
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

/**
 * Load a cart that can still change.
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @returns The open cart.
 * @throws AppError CART_NOT_FOUND (404) or CART_ALREADY_CHECKED_OUT (409).
 */
function requireOpenCart(store: DataStore, cartId: string): Cart {
  const cart = requireCart(store, cartId);
  if (cart.status !== "open") {
    throw new AppError(
      "CART_ALREADY_CHECKED_OUT",
      "Cart has already been checked out and can no longer change",
      {
        cartId,
        orderId: store.orders.findByCartId(cartId)?.id ?? null,
      },
    );
  }
  return cart;
}

/**
 * Reject a quantity that current stock can't cover. Advisory only; checkout re-checks.
 *
 * @param productId - Product being added or updated.
 * @param requested - Quantity asked for.
 * @param available - Current stock.
 * @throws AppError INSUFFICIENT_INVENTORY (409).
 */
function assertStockCovers(
  productId: string,
  requested: number,
  available: number,
): void {
  if (requested > available) {
    throw new AppError(
      "INSUFFICIENT_INVENTORY",
      `Only ${available} unit(s) of ${productId} available`,
      {
        items: [{ productId, requested, available }],
      },
    );
  }
}

/**
 * Create an empty cart (`POST /carts`).
 *
 * @param store - Data store.
 * @returns The new cart.
 */
export function createCart(store: DataStore): CartView {
  const now = new Date().toISOString();
  const cart: Cart = {
    id: randomUUID(),
    status: "open",
    createdAt: now,
    updatedAt: now,
  };
  store.carts.insert(cart);
  return buildView(store, cart);
}

/**
 * View a cart with live prices (`GET /carts/:cartId`).
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @returns The cart.
 * @throws AppError CART_NOT_FOUND (404).
 */
export function getCart(store: DataStore, cartId: string): CartView {
  return buildView(store, requireCart(store, cartId));
}

/**
 * Add a product that isn't in the cart yet (`POST /carts/:cartId/items`).
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @param productId - Product to add.
 * @param quantity - Units (1–1000).
 * @returns The updated cart.
 * @throws AppError CART_NOT_FOUND / PRODUCT_NOT_FOUND (404), or CART_ALREADY_CHECKED_OUT /
 *   ITEM_ALREADY_IN_CART / INSUFFICIENT_INVENTORY (409).
 */
export function addItem(
  store: DataStore,
  cartId: string,
  productId: string,
  quantity: number,
): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    const product = requireProduct(store, productId);
    const existing = store.carts.itemQuantity(cartId, productId);
    if (existing !== undefined) {
      throw new AppError(
        "ITEM_ALREADY_IN_CART",
        `${productId} is already in the cart; update its quantity instead`,
        {
          productId,
          quantity: existing,
        },
      );
    }
    assertStockCovers(productId, quantity, product.inventory);
    const now = new Date().toISOString();
    store.carts.insertItem(cartId, productId, quantity, now);
    store.carts.touch(cartId, now);
    return getCart(store, cartId);
  });
}

/**
 * Set a line's quantity (`PATCH /carts/:cartId/items/:productId`).
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @param productId - Product in the cart.
 * @param quantity - New quantity (1–1000).
 * @returns The updated cart.
 * @throws AppError CART_NOT_FOUND / PRODUCT_NOT_FOUND / CART_ITEM_NOT_FOUND (404), or
 *   CART_ALREADY_CHECKED_OUT / INSUFFICIENT_INVENTORY (409).
 */
export function updateItem(
  store: DataStore,
  cartId: string,
  productId: string,
  quantity: number,
): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    const product = requireProduct(store, productId);
    assertStockCovers(productId, quantity, product.inventory);
    if (!store.carts.setItemQuantity(cartId, productId, quantity)) {
      throw new AppError(
        "CART_ITEM_NOT_FOUND",
        `${productId} is not in the cart`,
        { productId },
      );
    }
    store.carts.touch(cartId, new Date().toISOString());
    return getCart(store, cartId);
  });
}

/**
 * Remove a line (`DELETE /carts/:cartId/items/:productId`).
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @param productId - Product to remove.
 * @returns The updated cart.
 * @throws AppError CART_NOT_FOUND / CART_ITEM_NOT_FOUND (404) or CART_ALREADY_CHECKED_OUT (409).
 */
export function removeItem(
  store: DataStore,
  cartId: string,
  productId: string,
): CartView {
  return store.write(() => {
    requireOpenCart(store, cartId);
    if (!store.carts.deleteItem(cartId, productId)) {
      throw new AppError(
        "CART_ITEM_NOT_FOUND",
        `${productId} is not in the cart`,
        { productId },
      );
    }
    store.carts.touch(cartId, new Date().toISOString());
    return getCart(store, cartId);
  });
}
