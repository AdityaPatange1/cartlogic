import type { DB } from '../index.ts';
import type { CartLineRecord, CartRecord } from '../records.ts';

const COLUMNS = 'id, status, created_at AS createdAt, updated_at AS updatedAt';

export function cartRepository(db: DB) {
  const insert = db.prepare('INSERT INTO carts (id, status, created_at, updated_at) VALUES (@id, @status, @createdAt, @updatedAt)');
  const findById = db.prepare(`SELECT ${COLUMNS} FROM carts WHERE id = ?`);
  const lines = db.prepare(
    `SELECT ci.product_id AS productId, p.name, p.price_cents AS priceCents, p.inventory, ci.quantity
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = ?
      ORDER BY ci.added_at, ci.product_id`,
  );
  const itemQuantity = db.prepare('SELECT quantity FROM cart_items WHERE cart_id = ? AND product_id = ?').pluck();
  const insertItem = db.prepare(
    'INSERT INTO cart_items (cart_id, product_id, quantity, added_at) VALUES (@cartId, @productId, @quantity, @now)',
  );
  const setItemQuantity = db.prepare(
    'UPDATE cart_items SET quantity = @quantity WHERE cart_id = @cartId AND product_id = @productId',
  );
  const deleteItem = db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?');
  const touch = db.prepare('UPDATE carts SET updated_at = ? WHERE id = ?');
  const markCheckedOut = db.prepare(`UPDATE carts SET status = 'checked_out', updated_at = ? WHERE id = ? AND status = 'open'`);

  return {
    insert(cart: CartRecord): void {
      insert.run(cart);
    },

    findById: (id: string): CartRecord | undefined => findById.get(id) as CartRecord | undefined,

    /** Cart lines with each product's current name, price and stock, in the order they were added. */
    lines: (cartId: string): CartLineRecord[] => lines.all(cartId) as CartLineRecord[],

    itemQuantity: (cartId: string, productId: string): number | undefined =>
      itemQuantity.get(cartId, productId) as number | undefined,

    insertItem(cartId: string, productId: string, quantity: number, now: string): void {
      insertItem.run({ cartId, productId, quantity, now });
    },

    /** Returns false when the product is not in the cart. */
    setItemQuantity: (cartId: string, productId: string, quantity: number): boolean =>
      setItemQuantity.run({ cartId, productId, quantity }).changes === 1,

    /** Returns false when the product is not in the cart. */
    deleteItem: (cartId: string, productId: string): boolean => deleteItem.run(cartId, productId).changes === 1,

    touch(cartId: string, now: string): void {
      touch.run(now, cartId);
    },

    /** Close an open cart. Returns false if it was not open. */
    markCheckedOut: (cartId: string, now: string): boolean => markCheckedOut.run(now, cartId).changes === 1,
  };
}

export type CartRepository = ReturnType<typeof cartRepository>;
