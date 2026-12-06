import type { DB } from '../db/index.ts';
import { AppError } from '../errors.ts';
import { CURRENCY } from '../money.ts';

export interface OrderRow {
  id: string;
  order_number: number;
  cart_id: string;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  coupon_code: string | null;
  discount_percent: number | null;
  created_at: string;
}

interface OrderItemRow {
  product_id: string;
  product_name: string;
  unit_price_cents: number;
  quantity: number;
  line_total_cents: number;
}

export interface OrderView {
  id: string;
  orderNumber: number;
  cartId: string;
  status: 'placed';
  currency: string;
  items: {
    productId: string;
    productName: string;
    unitPriceCents: number;
    quantity: number;
    lineTotalCents: number;
  }[];
  subtotalCents: number;
  discount: { couponCode: string; percent: number; amountCents: number } | null;
  discountCents: number;
  totalCents: number;
  createdAt: string;
}

const ORDER_COLUMNS =
  'id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at';

export function findOrderRowByCart(db: DB, cartId: string): OrderRow | undefined {
  return db.prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE cart_id = ?`).get(cartId) as OrderRow | undefined;
}

/** Build the API view purely from the order's own snapshot rows, never from current product data. */
export function toOrderView(db: DB, row: OrderRow): OrderView {
  const items = db
    .prepare(
      `SELECT product_id, product_name, unit_price_cents, quantity, line_total_cents
         FROM order_items WHERE order_id = ? ORDER BY product_id`,
    )
    .all(row.id) as OrderItemRow[];
  return {
    id: row.id,
    orderNumber: row.order_number,
    cartId: row.cart_id,
    status: 'placed',
    currency: CURRENCY,
    items: items.map((i) => ({
      productId: i.product_id,
      productName: i.product_name,
      unitPriceCents: i.unit_price_cents,
      quantity: i.quantity,
      lineTotalCents: i.line_total_cents,
    })),
    subtotalCents: row.subtotal_cents,
    discount:
      row.coupon_code !== null && row.discount_percent !== null
        ? { couponCode: row.coupon_code, percent: row.discount_percent, amountCents: row.discount_cents }
        : null,
    discountCents: row.discount_cents,
    totalCents: row.total_cents,
    createdAt: row.created_at,
  };
}

export function getOrder(db: DB, orderId: string): OrderView {
  const row = db.prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ?`).get(orderId) as OrderRow | undefined;
  if (!row) throw new AppError('ORDER_NOT_FOUND', `Order ${orderId} does not exist`, { orderId });
  return toOrderView(db, row);
}

export function listOrders(db: DB): OrderView[] {
  const rows = db.prepare(`SELECT ${ORDER_COLUMNS} FROM orders ORDER BY order_number`).all() as OrderRow[];
  return rows.map((r) => toOrderView(db, r));
}
