/**
 * SQL for `orders` and `order_items`.
 */
import type { DB } from "../index.ts";
import type { OrderItem, Order } from "../../models/index.ts";

/** Columns mapped onto the Order model (minus items). */
const COLUMNS = `id, order_number AS orderNumber, cart_id AS cartId, subtotal_cents AS subtotalCents,
  discount_cents AS discountCents, total_cents AS totalCents, coupon_code AS couponCode,
  discount_percent AS discountPercent, created_at AS createdAt`;

/** An order row before its items are attached. */
type OrderHeader = Omit<Order, "items">;

/**
 * Create the order repository.
 *
 * @param db - The connection.
 * @returns Order queries.
 */
export function orderRepository(db: DB) {
  const findById = db.prepare(`SELECT ${COLUMNS} FROM orders WHERE id = ?`);
  const findByCartId = db.prepare(
    `SELECT ${COLUMNS} FROM orders WHERE cart_id = ?`,
  );
  const list = db.prepare(
    `SELECT ${COLUMNS} FROM orders ORDER BY order_number`,
  );
  const items = db.prepare(
    `SELECT product_id AS productId, product_name AS productName, unit_price_cents AS unitPriceCents,
            quantity, line_total_cents AS lineTotalCents
       FROM order_items WHERE order_id = ? ORDER BY product_id`,
  );
  const count = db.prepare("SELECT COUNT(*) FROM orders").pluck();
  const nextOrderNumber = db
    .prepare("SELECT COALESCE(MAX(order_number), 0) + 1 FROM orders")
    .pluck();
  const insertOrder = db.prepare(
    `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
     VALUES (@id, @orderNumber, @cartId, @subtotalCents, @discountCents, @totalCents, @couponCode, @discountPercent, @createdAt)`,
  );
  const insertItem = db.prepare(
    `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
     VALUES (@orderId, @productId, @productName, @unitPriceCents, @quantity, @lineTotalCents)`,
  );

  /**
   * Attach an order's items.
   *
   * @param header - The order row, or undefined.
   * @returns The full order, or undefined.
   */
  const withItems = (header: OrderHeader | undefined): Order | undefined =>
    header && { ...header, items: items.all(header.id) as OrderItem[] };

  return {
    /**
     * One order with its items.
     *
     * @param id - Order UUID.
     * @returns The order, or undefined.
     */
    findById: (id: string): Order | undefined =>
      withItems(findById.get(id) as OrderHeader | undefined),

    /**
     * The order a cart produced.
     *
     * @param cartId - Cart UUID.
     * @returns The order, or undefined if the cart isn't checked out.
     */
    findByCartId: (cartId: string): Order | undefined =>
      withItems(findByCartId.get(cartId) as OrderHeader | undefined),

    /**
     * All orders with items, oldest first (one item query per order; fine for an admin list).
     *
     * @returns Every order.
     */
    list: (): Order[] =>
      (list.all() as OrderHeader[]).map((h) => ({
        ...h,
        items: items.all(h.id) as OrderItem[],
      })),

    /**
     * How many orders exist. Coupon milestones are based on this.
     *
     * @returns The count.
     */
    count: (): number => count.get() as number,

    /**
     * The next order number. Only safe inside a write transaction.
     *
     * @returns MAX + 1 (1 for the first order).
     */
    nextOrderNumber: (): number => nextOrderNumber.get() as number,

    /**
     * Save an order and its items. Call inside a write transaction.
     *
     * @param order - The full order.
     */
    insert(order: Order): void {
      const { items: lines, ...header } = order;
      insertOrder.run(header);
      for (const line of lines) insertItem.run({ orderId: order.id, ...line });
    },
  };
}

/** The order repository's API. */
export type OrderRepository = ReturnType<typeof orderRepository>;
