/**
 * Domain models: the shared vocabulary of the service layer and the database layer.
 *
 * One model per file. Models are pure, type-only data contracts. They contain no behaviour, no
 * persistence code and no imports from other layers. `test/architecture.test.ts` enforces this.
 * They are distinct from the API's response views (`src/api/responses.ts`): services translate
 * models into views, so the HTTP shape can evolve independently of the domain.
 *
 *   Product ◀──────── CartLine ◀──── Cart ──(checkout, once)──▶ Order ──▶ OrderItem (snapshot)
 *                     (live join)     │                            │
 *                                     └ status: CartStatus         └ couponCode ──▶ Coupon
 *
 *   Report read models (aggregates, never stored): ProductSales, OrderTotals, CouponCounts.
 *
 * Conventions shared by every model
 *   - Money is integer minor units (cents) in fields ending in `Cents`. Never floating point.
 *   - Timestamps are ISO-8601 UTC strings with millisecond precision.
 *   - Ids: products use slugs, carts and orders use random UUIDs, coupons use generated codes.
 */
export type { CartStatus, Cart } from './cart.ts';
export type { CartLine } from './cart-line.ts';
export type { Coupon } from './coupon.ts';
export type { CouponCounts } from './coupon-counts.ts';
export type { Order } from './order.ts';
export type { OrderItem } from './order-item.ts';
export type { OrderTotals } from './order-totals.ts';
export type { Product } from './product.ts';
export type { ProductSales } from './product-sales.ts';
