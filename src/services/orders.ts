import type { OrderView } from '../api/responses.ts';
import type { OrderRecord } from '../db/records.ts';
import type { DataStore } from '../db/store.ts';
import { AppError } from '../errors.ts';
import { CURRENCY } from '../money.ts';

export type { OrderView };

/** Build the API view purely from the order's own snapshot, never from current product data. */
export function toOrderView(order: OrderRecord): OrderView {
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

export function getOrder(store: DataStore, orderId: string): OrderView {
  const order = store.orders.findById(orderId);
  if (!order) throw new AppError('ORDER_NOT_FOUND', `Order ${orderId} does not exist`, { orderId });
  return toOrderView(order);
}

export function listOrders(store: DataStore): OrderView[] {
  return store.orders.list().map(toOrderView);
}
