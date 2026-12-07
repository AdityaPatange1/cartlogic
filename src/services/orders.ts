/**
 * Read access to placed orders. Orders are built only from their own snapshot,
 * so they never change when products do.
 */
import type { OrderView } from "../api/responses.ts";
import type { Order } from "../models/index.ts";
import type { DataStore } from "../db/store.ts";
import { AppError } from "../errors.ts";
import { CURRENCY } from "../money.ts";

export type { OrderView };

/**
 * Map an order to its API shape. `discount` is null when no coupon was used.
 *
 * @param order - The order, with its items.
 * @returns The API view.
 */
export function toOrderView(order: Order): OrderView {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    cartId: order.cartId,
    status: "placed",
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
        ? {
            couponCode: order.couponCode,
            percent: order.discountPercent,
            amountCents: order.discountCents,
          }
        : null,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
  };
}

/**
 * Get one order (`GET /orders/:orderId`).
 *
 * @param store - Data store.
 * @param orderId - Order UUID.
 * @returns The order.
 * @throws AppError ORDER_NOT_FOUND (404).
 */
export function getOrder(store: DataStore, orderId: string): OrderView {
  const order = store.orders.findById(orderId);
  if (!order)
    throw new AppError("ORDER_NOT_FOUND", `Order ${orderId} does not exist`, {
      orderId,
    });
  return toOrderView(order);
}

/**
 * List all orders, oldest first (`GET /admin/orders`).
 *
 * @param store - Data store.
 * @returns Every order.
 */
export function listOrders(store: DataStore): OrderView[] {
  return store.orders.list().map(toOrderView);
}
