import { randomUUID } from 'node:crypto';
import type { CartView } from '../api/responses.ts';
import type { CartRecord } from '../db/records.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';
import { CURRENCY, lineTotal, sumCents } from '../money.ts';
import { requireProduct } from './products.ts';

export function requireCart(store: DataStore, cartId: string): CartRecord {
  const cart = store.carts.findById(cartId);
  if (!cart) throw new AppError('CART_NOT_FOUND', `Cart ${cartId} does not exist`, { cartId });
  return cart;
}

function buildView(store: DataStore, cart: CartRecord): CartView {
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

function requireOpenCart(store: DataStore, cartId: string): CartRecord {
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
 * Fail fast when the requested quantity exceeds current stock. This is advisory only: carts do not
 * reserve inventory, and checkout re-validates stock inside its own transaction.
 */
function assertStockCovers(productId: string, requested: number, available: number): void {
  if (requested > available) {
    throw new AppError('INSUFFICIENT_INVENTORY', `Only ${available} unit(s) of ${productId} available`, {
      items: [{ productId, requested, available }],
    });
  }
}

export function createCart(store: DataStore): CartView {
  const now = new Date().toISOString();
  const cart: CartRecord = { id: randomUUID(), status: 'open', createdAt: now, updatedAt: now };
  store.carts.insert(cart);
  return buildView(store, cart);
}

export function getCart(store: DataStore, cartId: string): CartView {
  return buildView(store, requireCart(store, cartId));
}

/**
 * Add a product that is not yet in the cart. Adding a product that is already present is rejected
 * (ITEM_ALREADY_IN_CART) rather than incrementing, so a retried request cannot silently double the
 * quantity. Use updateItem to change quantities.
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

/** Set (not increment) the quantity of a line already in the cart. Idempotent under retries. */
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
