/**
 * Checkout: turns an open cart into a placed order, atomically and retry-safely.
 * There's no payment step; a successful checkout counts as paid.
 */
import { randomUUID } from "node:crypto";
import type { Order } from "../models/index.ts";
import type { DataStore } from "../db/store.ts";
import { AppError, invariant } from "../errors.ts";
import { lineTotal, percentDiscount, sumCents } from "../money.ts";
import { requireCart } from "./carts.ts";
import { normalizeCouponCode } from "./coupons.ts";
import { toOrderView, type OrderView } from "./orders.ts";

/** Checkout options. */
export interface CheckoutRequest {
  /** Coupon to redeem (case-insensitive). A retry must send the same one to replay. */
  couponCode?: string | undefined;
}

/** Checkout outcome. */
export interface CheckoutResult {
  /** The new order, or the original one on a replay. */
  order: OrderView;
  /** True when this call repeated an earlier successful checkout and changed nothing. */
  replayed: boolean;
}

/**
 * Place the order for a cart (`POST /carts/:cartId/checkout`).
 *
 * Everything happens in one locked transaction: either the order is created, stock is taken,
 * the coupon is used and the cart closes, or nothing changes at all.
 *
 * Retries are safe because the cart is the idempotency key. Checking out a closed cart again
 * with the same coupon returns the original order; a different coupon is a 409.
 *
 * Checks run in this order: cart → not empty → stock → coupon.
 *
 * @param store - Data store.
 * @param cartId - Cart UUID.
 * @param request - Optional coupon.
 * @returns The order, and whether this was a replay.
 * @throws AppError CART_NOT_FOUND (404), CART_EMPTY / COUPON_NOT_FOUND (422), or
 *   CART_ALREADY_CHECKED_OUT / INSUFFICIENT_INVENTORY / COUPON_ALREADY_REDEEMED (409).
 */
export function checkout(
  store: DataStore,
  cartId: string,
  request: CheckoutRequest = {},
): CheckoutResult {
  return store.write(() => {
    const cart = requireCart(store, cartId);
    const couponCode =
      request.couponCode === undefined
        ? null
        : normalizeCouponCode(request.couponCode);

    // Already checked out: replay the original order, or refuse if the request differs.
    if (cart.status === "checked_out") {
      const existing = store.orders.findByCartId(cartId);
      invariant(existing, `checked-out cart ${cartId} has no order`);
      if (existing.couponCode !== couponCode) {
        throw new AppError(
          "CART_ALREADY_CHECKED_OUT",
          "Cart was already checked out with a different coupon",
          {
            cartId,
            orderId: existing.id,
            couponCode: existing.couponCode,
          },
        );
      }
      return { order: toOrderView(existing), replayed: true };
    }

    const lines = store.carts.lines(cartId);
    if (lines.length === 0) {
      throw new AppError("CART_EMPTY", "Cannot check out an empty cart", {
        cartId,
      });
    }

    // Report every short line at once so the customer can fix them together.
    const shortages = lines
      .filter((l) => l.quantity > l.inventory)
      .map((l) => ({
        productId: l.productId,
        requested: l.quantity,
        available: l.inventory,
      }));
    if (shortages.length > 0) {
      throw new AppError(
        "INSUFFICIENT_INVENTORY",
        "Not enough inventory to fulfil the cart",
        { items: shortages },
      );
    }

    // Charge today's price, not the price when the item was added.
    const items = lines.map((l) => ({
      productId: l.productId,
      productName: l.name,
      unitPriceCents: l.priceCents,
      quantity: l.quantity,
      lineTotalCents: lineTotal(l.priceCents, l.quantity),
    }));
    const subtotalCents = sumCents(items.map((i) => i.lineTotalCents));

    let discountPercent: number | null = null;
    if (couponCode !== null) {
      const coupon = store.coupons.findByCode(couponCode);
      if (!coupon) {
        throw new AppError(
          "COUPON_NOT_FOUND",
          `Coupon ${couponCode} does not exist`,
          { couponCode },
        );
      }
      if (coupon.redeemedOrderId !== null) {
        throw new AppError(
          "COUPON_ALREADY_REDEEMED",
          `Coupon ${couponCode} has already been redeemed`,
          { couponCode },
        );
      }
      discountPercent = coupon.discountPercent;
    }
    const discountCents =
      discountPercent === null
        ? 0
        : percentDiscount(subtotalCents, discountPercent);
    const totalCents = subtotalCents - discountCents;
    invariant(
      totalCents >= 0 && discountCents <= subtotalCents,
      "discount exceeds subtotal",
    );

    const now = new Date().toISOString();
    const order: Order = {
      id: randomUUID(),
      orderNumber: store.orders.nextOrderNumber(),
      cartId,
      subtotalCents,
      discountCents,
      totalCents,
      couponCode,
      discountPercent,
      createdAt: now,
      items,
    };
    store.orders.insert(order);

    // Conditional writes are a second guard on top of the checks above.
    for (const item of items) {
      const taken = store.products.decrementInventory(
        item.productId,
        item.quantity,
        now,
      );
      invariant(
        taken,
        `inventory for ${item.productId} changed inside the checkout transaction`,
      );
    }
    if (
      couponCode !== null &&
      !store.coupons.claim(couponCode, order.id, now)
    ) {
      throw new AppError(
        "COUPON_ALREADY_REDEEMED",
        `Coupon ${couponCode} has already been redeemed`,
        { couponCode },
      );
    }

    invariant(
      store.carts.markCheckedOut(cartId, now),
      `cart ${cartId} was not open at commit`,
    );
    return { order: toOrderView(order), replayed: false };
  });
}
