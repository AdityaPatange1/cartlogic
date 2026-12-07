/**
 * Domain models, one per file. Plain types with no behaviour, shared by the services and the
 * database layer. Services turn them into API views.
 *
 *   Product ◀── CartLine ◀── Cart ──checkout──▶ Order ──▶ OrderItem (frozen copy)
 *                                                 └── couponCode ──▶ Coupon
 *
 *   Report rows (never stored): ProductSales, OrderTotals, CouponCounts.
 *
 * Money is integer cents in `…Cents` fields. Timestamps are ISO-8601 UTC strings.
 */
export type { CartStatus, Cart } from "./cart.ts";
export type { CartLine } from "./cart-line.ts";
export type { Coupon, CouponKind } from "./coupon.ts";
export type { CouponCounts } from "./coupon-counts.ts";
export type { Order } from "./order.ts";
export type { OrderItem } from "./order-item.ts";
export type { OrderTotals } from "./order-totals.ts";
export type { Product } from "./product.ts";
export type { ProductSales } from "./product-sales.ts";
