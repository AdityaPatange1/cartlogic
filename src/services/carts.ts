import { randomUUID } from 'node:crypto';
import { writeTransaction } from '../db/tx.ts';
import type { DB } from '../db/index.ts';
import { AppError } from '../errors.ts';
import { CURRENCY, lineTotal, sumCents } from '../money.ts';
import { requireProductRow } from './products.ts';

export type CartStatus = 'open' | 'checked_out';

export interface CartRow {
  id: string;
  status: CartStatus;
  created_at: string;
  updated_at: string;
}

/** A cart line joined with the product's *current* price and stock. */
export interface CartLineRow {
  product_id: string;
  name: string;
  price_cents: number;
  inventory: number;
  quantity: number;
}

export interface CartView {
  id: string;
  status: CartStatus;
  orderId: string | null;
  currency: string;
  items: {
    productId: string;
    name: string;
    unitPriceCents: number;
    quantity: number;
    lineTotalCents: number;
    availableInventory: number;
    /** false when current stock can no longer cover this line; checkout would be rejected. */
    inStock: boolean;
  }[];
  itemCount: number;
  subtotalCents: number;
  createdAt: string;
  updatedAt: string;
}

export function findCartRow(db: DB, cartId: string): CartRow | undefined {
  return db.prepare('SELECT id, status, created_at, updated_at FROM carts WHERE id = ?').get(cartId) as
    | CartRow
    | undefined;
}

export function requireCartRow(db: DB, cartId: string): CartRow {
  const cart = findCartRow(db, cartId);
  if (!cart) throw new AppError('CART_NOT_FOUND', `Cart ${cartId} does not exist`, { cartId });
  return cart;
}

export function cartLines(db: DB, cartId: string): CartLineRow[] {
  return db
    .prepare(
      `SELECT ci.product_id, p.name, p.price_cents, p.inventory, ci.quantity
         FROM cart_items ci
         JOIN products p ON p.id = ci.product_id
        WHERE ci.cart_id = ?
        ORDER BY ci.added_at, ci.product_id`,
    )
    .all(cartId) as CartLineRow[];
}

function orderIdForCart(db: DB, cartId: string): string | null {
  const row = db.prepare('SELECT id FROM orders WHERE cart_id = ?').get(cartId) as { id: string } | undefined;
  return row?.id ?? null;
}

function buildView(db: DB, cart: CartRow): CartView {
  const items = cartLines(db, cart.id).map((l) => ({
    productId: l.product_id,
    name: l.name,
    unitPriceCents: l.price_cents,
    quantity: l.quantity,
    lineTotalCents: lineTotal(l.price_cents, l.quantity),
    availableInventory: l.inventory,
    inStock: l.quantity <= l.inventory,
  }));
  return {
    id: cart.id,
    status: cart.status,
    orderId: cart.status === 'checked_out' ? orderIdForCart(db, cart.id) : null,
    currency: CURRENCY,
    items,
    itemCount: items.reduce((n, i) => n + i.quantity, 0),
    subtotalCents: sumCents(items.map((i) => i.lineTotalCents)),
    createdAt: cart.created_at,
    updatedAt: cart.updated_at,
  };
}

function requireOpenCart(db: DB, cartId: string): CartRow {
  const cart = requireCartRow(db, cartId);
  if (cart.status !== 'open') {
    throw new AppError('CART_ALREADY_CHECKED_OUT', 'Cart has already been checked out and can no longer change', {
      cartId,
      orderId: orderIdForCart(db, cartId),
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

function touch(db: DB, cartId: string): void {
  db.prepare('UPDATE carts SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), cartId);
}

export function createCart(db: DB): CartView {
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare('INSERT INTO carts (id, status, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, 'open', now, now);
  return getCart(db, id);
}

export function getCart(db: DB, cartId: string): CartView {
  return buildView(db, requireCartRow(db, cartId));
}

/**
 * Add a product that is not yet in the cart. Adding a product that is already present is rejected
 * (ITEM_ALREADY_IN_CART) rather than incrementing, so a retried request cannot silently double the
 * quantity. Use updateItem to change quantities.
 */
export function addItem(db: DB, cartId: string, productId: string, quantity: number): CartView {
  return writeTransaction(db, () => {
    requireOpenCart(db, cartId);
    const product = requireProductRow(db, productId);
    const existing = db
      .prepare('SELECT quantity FROM cart_items WHERE cart_id = ? AND product_id = ?')
      .get(cartId, productId) as { quantity: number } | undefined;
    if (existing) {
      throw new AppError('ITEM_ALREADY_IN_CART', `${productId} is already in the cart; update its quantity instead`, {
        productId,
        quantity: existing.quantity,
      });
    }
    assertStockCovers(productId, quantity, product.inventory);
    db.prepare('INSERT INTO cart_items (cart_id, product_id, quantity, added_at) VALUES (?, ?, ?, ?)').run(
      cartId,
      productId,
      quantity,
      new Date().toISOString(),
    );
    touch(db, cartId);
    return getCart(db, cartId);
  });
}

/** Set (not increment) the quantity of a line already in the cart. Idempotent under retries. */
export function updateItem(db: DB, cartId: string, productId: string, quantity: number): CartView {
  return writeTransaction(db, () => {
    requireOpenCart(db, cartId);
    const product = requireProductRow(db, productId);
    assertStockCovers(productId, quantity, product.inventory);
    const result = db
      .prepare('UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND product_id = ?')
      .run(quantity, cartId, productId);
    if (result.changes === 0) {
      throw new AppError('CART_ITEM_NOT_FOUND', `${productId} is not in the cart`, { productId });
    }
    touch(db, cartId);
    return getCart(db, cartId);
  });
}

export function removeItem(db: DB, cartId: string, productId: string): CartView {
  return writeTransaction(db, () => {
    requireOpenCart(db, cartId);
    const result = db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?').run(cartId, productId);
    if (result.changes === 0) {
      throw new AppError('CART_ITEM_NOT_FOUND', `${productId} is not in the cart`, { productId });
    }
    touch(db, cartId);
    return getCart(db, cartId);
  });
}
