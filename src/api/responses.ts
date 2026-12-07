/**
 * Response schemas. Service return types are derived from these (`z.infer`), so the compiler
 * rejects any drift between what the code returns and what the OpenAPI document promises. The
 * contract tests additionally validate real responses against them at runtime.
 *
 * Objects are strict: an undocumented field in a response is a contract violation.
 */
import { ERROR_STATUS, type ErrorCode } from '../errors.ts';
import { z } from './zod.ts';

const Cents = (description: string, example: number) =>
  z.int().min(0).openapi({ description: `${description} Integer minor units (cents).`, example });

const Timestamp = z.iso.datetime().openapi({ description: 'ISO-8601 UTC timestamp.', example: '2026-12-06T17:56:33.102Z' });
const Uuid = (example: string) => z.string().openapi({ format: 'uuid', example });
const Currency = z.literal('USD').openapi({ description: 'ISO-4217 currency of every amount in the response.' });

// ---------------------------------------------------------------------------------------------
// Errors

const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];

export const ErrorCodeSchema = z.enum(ERROR_CODES).openapi('ErrorCode', {
  description: 'Stable, machine-readable error code. Each code always maps to the same HTTP status.',
});

export const ErrorResponseSchema = z
  .strictObject({
    error: z.strictObject({
      code: ErrorCodeSchema,
      message: z.string().openapi({ description: 'Human-readable explanation. Do not parse.' }),
      details: z
        .record(z.string(), z.unknown())
        .optional()
        .openapi({ description: 'Code-specific, machine-readable context (see each operation).' }),
    }),
  })
  .openapi('ErrorResponse');

// ---------------------------------------------------------------------------------------------
// Products

export const ProductSchema = z
  .strictObject({
    id: z.string().openapi({ example: 'classic-tee' }),
    name: z.string().openapi({ example: 'Classic Cotton T-Shirt' }),
    priceCents: Cents('Current unit price.', 1999),
    inventory: z.int().min(0).openapi({ description: 'Units currently available.', example: 100 }),
  })
  .openapi('Product');

export const ProductListSchema = z.strictObject({ products: z.array(ProductSchema) }).openapi('ProductList');

// ---------------------------------------------------------------------------------------------
// Carts

export const CartItemSchema = z
  .strictObject({
    productId: z.string().openapi({ example: 'classic-tee' }),
    name: z.string().openapi({ example: 'Classic Cotton T-Shirt' }),
    unitPriceCents: Cents("The product's *current* price, which checkout will charge.", 1999),
    quantity: z.int().min(1).openapi({ example: 3 }),
    lineTotalCents: Cents('unitPriceCents × quantity.', 5997),
    availableInventory: z.int().min(0).openapi({ example: 100 }),
    inStock: z.boolean().openapi({
      description: 'false when current stock no longer covers this line; checkout would be rejected.',
    }),
  })
  .openapi('CartItem');

export const CartSchema = z
  .strictObject({
    id: Uuid('16f82ac1-fa1e-48b4-b560-a6054a11a613'),
    status: z.enum(['open', 'checked_out']).openapi({ description: 'A checked-out cart can no longer change.' }),
    orderId: Uuid('ff9d6ccc-d173-420c-a0ab-06ee637cfd95')
      .nullable()
      .openapi({ description: 'The order created from this cart, once checked out.' }),
    currency: Currency,
    items: z.array(CartItemSchema),
    itemCount: z.int().min(0).openapi({ description: 'Sum of quantities.', example: 3 }),
    subtotalCents: Cents('Sum of line totals at current prices.', 5997),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi('Cart');

// ---------------------------------------------------------------------------------------------
// Orders

export const OrderItemSchema = z
  .strictObject({
    productId: z.string().openapi({ example: 'denim-jacket' }),
    productName: z.string().openapi({ description: 'Product name at the time of purchase.', example: 'Denim Jacket' }),
    unitPriceCents: Cents('Price charged per unit at checkout.', 7950),
    quantity: z.int().min(1).openapi({ example: 1 }),
    lineTotalCents: Cents('unitPriceCents × quantity.', 7950),
  })
  .openapi('OrderItem');

export const OrderDiscountSchema = z
  .strictObject({
    couponCode: z.string().openapi({ example: 'SAVE10-ZSSZY7WF' }),
    percent: z.int().min(1).max(100).openapi({ example: 10 }),
    amountCents: Cents('round_half_up(subtotal × percent / 100), capped at the subtotal.', 795),
  })
  .openapi('OrderDiscount');

export const OrderSchema = z
  .strictObject({
    id: Uuid('ff9d6ccc-d173-420c-a0ab-06ee637cfd95'),
    orderNumber: z.int().min(1).openapi({ description: '1-based sequence of placed orders.', example: 3 }),
    cartId: Uuid('c3399e61-a426-421a-be7b-b77275e2f63b'),
    status: z.literal('placed'),
    currency: Currency,
    items: z.array(OrderItemSchema).openapi({ description: 'Immutable snapshot taken at checkout.' }),
    subtotalCents: Cents('Sum of line totals.', 7950),
    discount: OrderDiscountSchema.nullable().openapi({ description: 'null when no coupon was used.' }),
    discountCents: Cents('Discount applied (0 without a coupon).', 795),
    totalCents: Cents('subtotalCents − discountCents. Never negative.', 7155),
    createdAt: Timestamp,
  })
  .openapi('Order');

export const OrderListSchema = z.strictObject({ orders: z.array(OrderSchema) }).openapi('OrderList');

// ---------------------------------------------------------------------------------------------
// Coupons and rewards

export const CouponSchema = z
  .strictObject({
    code: z.string().openapi({ example: 'SAVE10-ZSSZY7WF' }),
    milestone: z.int().min(1).openapi({ description: 'Order count (a multiple of n) that earned this coupon.', example: 5 }),
    discountPercent: z.int().min(1).max(100).openapi({ description: 'x, snapshotted at generation.', example: 10 }),
    status: z.enum(['available', 'redeemed']),
    createdAt: Timestamp,
    redeemedOrderId: Uuid('ff9d6ccc-d173-420c-a0ab-06ee637cfd95').nullable(),
    redeemedAt: Timestamp.nullable(),
  })
  .openapi('Coupon');

export const CouponListSchema = z.strictObject({ coupons: z.array(CouponSchema) }).openapi('CouponList');

export const RewardsStatusSchema = z
  .strictObject({
    nthOrder: z.int().min(1).openapi({ description: 'n: every nth placed order reaches a milestone.', example: 5 }),
    discountPercent: z.int().min(1).max(100).openapi({ description: 'x: discount of newly generated coupons.', example: 10 }),
    ordersPlaced: z.int().min(0).openapi({ example: 7 }),
    latestMilestone: z.int().min(0).openapi({ description: 'floor(ordersPlaced / n) × n; 0 if none reached.', example: 5 }),
    latestMilestoneRewarded: z.boolean(),
    eligibleForGeneration: z.boolean().openapi({ description: 'Whether POST /admin/coupons would generate a coupon now.' }),
    ordersUntilNextMilestone: z.int().min(1).openapi({ example: 3 }),
  })
  .openapi('RewardsStatus');

// ---------------------------------------------------------------------------------------------
// Report

export const SalesReportSchema = z
  .strictObject({
    generatedAt: Timestamp,
    currency: Currency,
    totalOrders: z.int().min(0).openapi({ example: 3 }),
    products: z.array(
      z
        .strictObject({
          productId: z.string().openapi({ example: 'classic-tee' }),
          name: z.string().openapi({ example: 'Classic Cotton T-Shirt' }),
          quantitySold: z.int().min(0).openapi({ example: 3 }),
          grossRevenueCents: Cents('Σ line totals for this product.', 5997),
        })
        .openapi('ProductSales'),
    ),
    revenue: z
      .strictObject({
        grossCents: Cents('Σ order subtotals (before discounts).', 15197),
        discountCents: Cents('Σ order discounts.', 795),
        netCents: Cents('Σ order totals = gross − discounts.', 14402),
      })
      .openapi('Revenue'),
    coupons: z
      .strictObject({
        generated: z.int().min(0).openapi({ example: 1 }),
        available: z.int().min(0).openapi({ example: 0 }),
        redeemed: z.int().min(0).openapi({ example: 1 }),
      })
      .openapi('CouponCounts'),
    rewards: RewardsStatusSchema,
  })
  .openapi('SalesReport');

// ---------------------------------------------------------------------------------------------
// Health

export const HelloSchema = z.strictObject({ message: z.string().openapi({ example: 'Hello, World!' }) }).openapi('Hello');
export const HealthSchema = z
  .strictObject({ status: z.literal('ok'), database: z.literal('ok') })
  .openapi('Health');

export type ProductView = z.infer<typeof ProductSchema>;
export type CartView = z.infer<typeof CartSchema>;
export type OrderView = z.infer<typeof OrderSchema>;
export type CouponView = z.infer<typeof CouponSchema>;
export type RewardsStatus = z.infer<typeof RewardsStatusSchema>;
export type SalesReport = z.infer<typeof SalesReportSchema>;
