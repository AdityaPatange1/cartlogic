/**
 * Order service: read access to placed orders.
 *
 * Orders are created only by the checkout service and are immutable afterwards. This module turns
 * the stored {@link Order} snapshot into its API view. It never consults current product data, so an
 * order always shows exactly what was bought and charged, even after products are renamed or
 * repriced (invariant I8).
 */
import type { OrderView } from '../api/responses.ts';
import type { Order } from '../models/index.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';
import { CURRENCY } from '../money.ts';

export type { OrderView };

/**
 * Map an {@link Order} to its API representation, using only the order's own snapshot.
 *
 * `discount` is `null` when no coupon was used. Otherwise it repeats the coupon code, the percentage
 * applied and the discount amount, so a client can explain the total without other lookups.
 *
 * @param order - The order, including its line items.
 * @returns The `Order` response body as documented in the OpenAPI spec.
 */
export function toOrderView(order: Order): OrderView {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    cartId: order.cartId,
    status: 'placed',
    currency: CURRENCY,
    items: order.items.map((i) => ({
      productId: i.productId,
      productName: i.productName,
      unitPriceCents: i.unitPriceCents,
      quantity: i.quantity,
      lineTotalCents: i.lineTotalCents,
    })),
    subtotalCents: order.subtotalCents,
    discount:
      order.couponCode !== null && order.discountPercent !== null
        ? { couponCode: order.couponCode, percent: order.discountPercent, amountCents: order.discountCents }
        : null,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
  };
}

/**
 * Get one order (`GET /orders/:orderId`).
 *
 * @param store - Data store to read from.
 * @param orderId - Order id (UUID).
 * @returns The order snapshot.
 * @throws AppError `ORDER_NOT_FOUND` (404) when no order has this id.
 */
export function getOrder(store: DataStore, orderId: string): OrderView {
  const order = store.orders.findById(orderId);
  if (!order) throw new AppError('ORDER_NOT_FOUND', `Order ${orderId} does not exist`, { orderId });
  return toOrderView(order);
}

/**
 * Admin: list every placed order (`GET /admin/orders`), oldest first. Unpaginated, which is
 * deliberate at exercise scale. This is the listing the sales report reconciles against.
 *
 * @param store - Data store to read from.
 * @returns All orders ordered by `orderNumber`.
 */
export function listOrders(store: DataStore): OrderView[] {
  return store.orders.list().map(toOrderView);
}
