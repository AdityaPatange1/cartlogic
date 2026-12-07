/**
 * SQL for `carts` and `cart_items`.
 */
import type { DB } from "../index.ts";
import type { CartLine, Cart } from "../../models/index.ts";

/** Columns mapped onto the Cart model. */
const COLUMNS = "id, status, created_at AS createdAt, updated_at AS updatedAt";

/**
 * Create the cart repository.
 *
 * @param db - The connection.
 * @returns Cart queries.
 */
export function cartRepository(db: DB) {
  const insert = db.prepare(
    "INSERT INTO carts (id, status, created_at, updated_at) VALUES (@id, @status, @createdAt, @updatedAt)",
  );
  const findById = db.prepare(`SELECT ${COLUMNS} FROM carts WHERE id = ?`);
  const lines = db.prepare(
    `SELECT ci.product_id AS productId, p.name, p.price_cents AS priceCents, p.inventory, ci.quantity
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = ?
      ORDER BY ci.added_at, ci.product_id`,
  );
  const itemQuantity = db
    .prepare(
      "SELECT quantity FROM cart_items WHERE cart_id = ? AND product_id = ?",
    )
    .pluck();
  const insertItem = db.prepare(
    "INSERT INTO cart_items (cart_id, product_id, quantity, added_at) VALUES (@cartId, @productId, @quantity, @now)",
  );
  const setItemQuantity = db.prepare(
    "UPDATE cart_items SET quantity = @quantity WHERE cart_id = @cartId AND product_id = @productId",
  );
  const deleteItem = db.prepare(
    "DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?",
  );
  const touch = db.prepare("UPDATE carts SET updated_at = ? WHERE id = ?");
  const markCheckedOut = db.prepare(
    `UPDATE carts SET status = 'checked_out', updated_at = ? WHERE id = ? AND status = 'open'`,
  );

  return {
    /**
     * Save a new cart.
     *
     * @param cart - The cart.
     */
    insert(cart: Cart): void {
      insert.run(cart);
    },

    /**
     * One cart.
     *
     * @param id - Cart UUID.
     * @returns The cart, or undefined.
     */
    findById: (id: string): Cart | undefined =>
      findById.get(id) as Cart | undefined,

    /**
     * A cart's lines with live product name, price and stock, in the order added.
     *
     * @param cartId - Cart UUID.
     * @returns The lines (empty if none).
     */
    lines: (cartId: string): CartLine[] => lines.all(cartId) as CartLine[],

    /**
     * How many of a product the cart holds.
     *
     * @param cartId - Cart UUID.
     * @param productId - Product slug.
     * @returns The quantity, or undefined if it's not in the cart.
     */
    itemQuantity: (cartId: string, productId: string): number | undefined =>
      itemQuantity.get(cartId, productId) as number | undefined,

    /**
     * Add a line.
     *
     * @param cartId - Cart UUID.
     * @param productId - Product slug.
     * @param quantity - Units.
     * @param now - Timestamp; also orders the lines.
     */
    insertItem(
      cartId: string,
      productId: string,
      quantity: number,
      now: string,
    ): void {
      insertItem.run({ cartId, productId, quantity, now });
    },

    /**
     * Set a line's quantity.
     *
     * @param cartId - Cart UUID.
     * @param productId - Product slug.
     * @param quantity - New quantity.
     * @returns False if the product isn't in the cart.
     */
    setItemQuantity: (
      cartId: string,
      productId: string,
      quantity: number,
    ): boolean =>
      setItemQuantity.run({ cartId, productId, quantity }).changes === 1,

    /**
     * Remove a line.
     *
     * @param cartId - Cart UUID.
     * @param productId - Product slug.
     * @returns False if the product wasn't in the cart.
     */
    deleteItem: (cartId: string, productId: string): boolean =>
      deleteItem.run(cartId, productId).changes === 1,

    /**
     * Bump `updated_at`.
     *
     * @param cartId - Cart UUID.
     * @param now - New timestamp.
     */
    touch(cartId: string, now: string): void {
      touch.run(now, cartId);
    },

    /**
     * Close an open cart. Only works once.
     *
     * @param cartId - Cart UUID.
     * @param now - Timestamp.
     * @returns False if it wasn't open.
     */
    markCheckedOut: (cartId: string, now: string): boolean =>
      markCheckedOut.run(now, cartId).changes === 1,
  };
}

/** The cart repository's API. */
export type CartRepository = ReturnType<typeof cartRepository>;
