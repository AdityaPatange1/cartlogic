/**
 * Order repository: all SQL for the `orders` and `order_items` tables.
 */
import type { DB } from '../index.ts';
import type { OrderItem, Order } from '../../models/index.ts';

/** Column list that maps `orders` rows onto the {@link Order} model (without its items). */
const COLUMNS = `id, order_number AS orderNumber, cart_id AS cartId, subtotal_cents AS subtotalCents,
  discount_cents AS discountCents, total_cents AS totalCents, coupon_code AS couponCode,
  discount_percent AS discountPercent, created_at AS createdAt`;

/** An order row before its line items are attached. */
type OrderHeader = Omit<Order, 'items'>;

/**
 * Create the order repository for a connection. Statements are prepared once, up front.
 *
 * @param db - Open, migrated connection.
 * @returns Order data-access operations.
 */
export function orderRepository(db: DB) {
  const findById = db.prepare(`SELECT ${COLUMNS} FROM orders WHERE id = ?`);
  const findByCartId = db.prepare(`SELECT ${COLUMNS} FROM orders WHERE cart_id = ?`);
  const list = db.prepare(`SELECT ${COLUMNS} FROM orders ORDER BY order_number`);
  const items = db.prepare(
    `SELECT product_id AS productId, product_name AS productName, unit_price_cents AS unitPriceCents,
            quantity, line_total_cents AS lineTotalCents
       FROM order_items WHERE order_id = ? ORDER BY product_id`,
  );
  const count = db.prepare('SELECT COUNT(*) FROM orders').pluck();
  const nextOrderNumber = db.prepare('SELECT COALESCE(MAX(order_number), 0) + 1 FROM orders').pluck();
  const insertOrder = db.prepare(
    `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
     VALUES (@id, @orderNumber, @cartId, @subtotalCents, @discountCents, @totalCents, @couponCode, @discountPercent, @createdAt)`,
  );
  const insertItem = db.prepare(
    `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity, line_total_cents)
     VALUES (@orderId, @productId, @productName, @unitPriceCents, @quantity, @lineTotalCents)`,
  );

  /**
   * Attach line items to an order header.
   *
   * @param header - The order row, or `undefined` when it wasn't found.
   * @returns The complete order, or `undefined` passed through.
   */
  const withItems = (header: OrderHeader | undefined): Order | undefined =>
    header && { ...header, items: items.all(header.id) as OrderItem[] };

  return {
    /**
     * Find one order, with its items.
     *
     * @param id - Order id (UUID).
     * @returns The order, or `undefined` when none has this id.
     */
    findById: (id: string): Order | undefined => withItems(findById.get(id) as OrderHeader | undefined),

    /**
     * Find the order a cart produced, with its items. Used for checkout replays and cart views.
     *
     * @param cartId - Cart id (UUID).
     * @returns The order, or `undefined` when the cart hasn't been checked out.
     */
    findByCartId: (cartId: string): Order | undefined =>
      withItems(findByCartId.get(cartId) as OrderHeader | undefined),

    /**
     * List every order with its items, oldest first. This issues one item query per order, which
     * is acceptable at exercise scale (admin only).
     *
     * @returns All orders ordered by `orderNumber`.
     */
    list: (): Order[] => (list.all() as OrderHeader[]).map((h) => ({ ...h, items: items.all(h.id) as OrderItem[] })),

    /**
     * Count placed orders. Coupon milestones are derived from this count.
     *
     * @returns The number of orders.
     */
    count: (): number => count.get() as number,

    /**
     * Allocate the next sequential order number (`MAX + 1`). This is only safe inside a write unit
     * of work, which holds the lock until the order is inserted. `UNIQUE (order_number)` is the
     * backstop.
     *
     * @returns The number the next order should take (1 for the first order).
     */
    nextOrderNumber: (): number => nextOrderNumber.get() as number,

    /**
     * Insert an order and its line snapshot. Call inside a write unit of work so header and lines
     * commit together. The schema's CHECK and UNIQUE constraints reject inconsistent totals, a
     * second order for the cart, or a reused coupon.
     *
     * @param order - The complete order, including its items.
     */
    insert(order: Order): void {
      const { items: lines, ...header } = order;
      insertOrder.run(header);
      for (const line of lines) insertItem.run({ orderId: order.id, ...line });
    },
  };
}

/** The order repository's interface, as exposed on the DataStore. */
export type OrderRepository = ReturnType<typeof orderRepository>;
