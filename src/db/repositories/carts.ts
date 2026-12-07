/**
 * Cart repository: all SQL for the `carts` and `cart_items` tables.
 */
import type { DB } from '../index.ts';
import type { CartLine, Cart } from '../../models/index.ts';

/** Column list that maps `carts` rows straight onto the {@link Cart} model. */
const COLUMNS = 'id, status, created_at AS createdAt, updated_at AS updatedAt';

/**
 * Create the cart repository for a connection. Statements are prepared once, up front.
 *
 * @param db - Open, migrated connection.
 * @returns Cart and cart-line data-access operations.
 */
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
    /**
     * Persist a new cart.
     *
     * @param cart - The cart to insert (normally `open` and empty).
     */
    insert(cart: Cart): void {
      insert.run(cart);
    },

    /**
     * Find one cart.
     *
     * @param id - Cart id (UUID).
     * @returns The cart, or `undefined` when none has this id.
     */
    findById: (id: string): Cart | undefined => findById.get(id) as Cart | undefined,

    /**
     * Read a cart's lines joined with each product's *current* name, price and stock.
     *
     * @param cartId - Cart id (UUID).
     * @returns The lines in the order they were added (empty for an empty or unknown cart).
     */
    lines: (cartId: string): CartLine[] => lines.all(cartId) as CartLine[],

    /**
     * Look up how many units of a product a cart holds.
     *
     * @param cartId - Cart id (UUID).
     * @param productId - Product id (slug).
     * @returns The line's quantity, or `undefined` when the product isn't in the cart.
     */
    itemQuantity: (cartId: string, productId: string): number | undefined =>
      itemQuantity.get(cartId, productId) as number | undefined,

    /**
     * Add a new line. The `(cart_id, product_id)` primary key rejects a duplicate line.
     *
     * @param cartId - Cart id (UUID).
     * @param productId - Product id (slug).
     * @param quantity - Units (positive).
     * @param now - Timestamp recorded as `added_at`, which also orders the lines.
     */
    insertItem(cartId: string, productId: string, quantity: number, now: string): void {
      insertItem.run({ cartId, productId, quantity, now });
    },

    /**
     * Set an existing line's quantity.
     *
     * @param cartId - Cart id (UUID).
     * @param productId - Product id (slug).
     * @param quantity - New absolute quantity (positive).
     * @returns `true` if the line existed and was updated, `false` if the product isn't in the cart.
     */
    setItemQuantity: (cartId: string, productId: string, quantity: number): boolean =>
      setItemQuantity.run({ cartId, productId, quantity }).changes === 1,

    /**
     * Remove a line.
     *
     * @param cartId - Cart id (UUID).
     * @param productId - Product id (slug).
     * @returns `true` if a line was removed, `false` if the product wasn't in the cart.
     */
    deleteItem: (cartId: string, productId: string): boolean => deleteItem.run(cartId, productId).changes === 1,

    /**
     * Record that the cart changed by setting `updated_at`.
     *
     * @param cartId - Cart id (UUID).
     * @param now - New `updated_at` timestamp (ISO-8601).
     */
    touch(cartId: string, now: string): void {
      touch.run(now, cartId);
    },

    /**
     * Close an open cart (`open → checked_out`), conditionally in a single statement, so a cart
     * can only ever be closed once.
     *
     * @param cartId - Cart id (UUID).
     * @param now - New `updated_at` timestamp (ISO-8601).
     * @returns `true` if the cart was open and is now closed, `false` otherwise (already closed or unknown).
     */
    markCheckedOut: (cartId: string, now: string): boolean => markCheckedOut.run(now, cartId).changes === 1,
  };
}

/** The cart repository's interface, as exposed on the DataStore. */
export type CartRepository = ReturnType<typeof cartRepository>;
