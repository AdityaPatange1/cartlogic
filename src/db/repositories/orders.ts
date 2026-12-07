import type { DB } from '../index.ts';
import type { OrderItemRecord, OrderRecord } from '../records.ts';

const COLUMNS = `id, order_number AS orderNumber, cart_id AS cartId, subtotal_cents AS subtotalCents,
  discount_cents AS discountCents, total_cents AS totalCents, coupon_code AS couponCode,
  discount_percent AS discountPercent, created_at AS createdAt`;

type OrderHeader = Omit<OrderRecord, 'items'>;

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

  const withItems = (header: OrderHeader | undefined): OrderRecord | undefined =>
    header && { ...header, items: items.all(header.id) as OrderItemRecord[] };

  return {
    findById: (id: string): OrderRecord | undefined => withItems(findById.get(id) as OrderHeader | undefined),

    findByCartId: (cartId: string): OrderRecord | undefined =>
      withItems(findByCartId.get(cartId) as OrderHeader | undefined),

    list: (): OrderRecord[] => (list.all() as OrderHeader[]).map((h) => ({ ...h, items: items.all(h.id) as OrderItemRecord[] })),

    count: (): number => count.get() as number,

    /** Next sequential order number. Only meaningful inside a write transaction. */
    nextOrderNumber: (): number => nextOrderNumber.get() as number,

    /** Insert an order and its line snapshot. Call inside a write transaction. */
    insert(order: OrderRecord): void {
      const { items: lines, ...header } = order;
      insertOrder.run(header);
      for (const line of lines) insertItem.run({ orderId: order.id, ...line });
    },
  };
}

export type OrderRepository = ReturnType<typeof orderRepository>;
