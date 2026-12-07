/**
 * Response schemas. Service return types are inferred from them, so code and spec can't drift.
 * Objects are strict: an undocumented field is a contract violation.
 */
import { ERROR_STATUS, type ErrorCode } from "../errors.ts";
import { z } from "./zod.ts";

/**
 * A non-negative amount in cents.
 *
 * @param description - What it is.
 * @param example - Example value.
 * @returns The schema.
 */
const Cents = (description: string, example: number) =>
  z
    .int()
    .min(0)
    .openapi({
      description: `${description} Integer minor units (cents).`,
      example,
    });

/** ISO-8601 UTC timestamp string, as produced by `Date#toISOString()`. */
const Timestamp = z.iso.datetime().openapi({
  description: "ISO-8601 UTC timestamp.",
  example: "2026-12-06T17:56:33.102Z",
});
/**
 * A UUID string.
 *
 * @param example - Example value.
 * @returns The schema.
 */
const Uuid = (example: string) =>
  z.string().openapi({ format: "uuid", example });
/** The single supported currency, echoed in every money-bearing response. */
const Currency = z.literal("USD").openapi({
  description: "ISO-4217 currency of every amount in the response.",
});

// ---------------------------------------------------------------------------------------------
// Errors

/** All error codes, for `z.enum`. */
const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];

/** Enum of every error code the API can return (component `ErrorCode`). */
export const ErrorCodeSchema = z.enum(ERROR_CODES).openapi("ErrorCode", {
  description:
    "Stable, machine-readable error code. Each code always maps to the same HTTP status.",
});

/** The error envelope used by every non-2xx response: `{ error: { code, message, details? } }`. */
export const ErrorResponseSchema = z
  .strictObject({
    error: z.strictObject({
      code: ErrorCodeSchema,
      message: z
        .string()
        .openapi({ description: "Human-readable explanation. Do not parse." }),
      details: z.record(z.string(), z.unknown()).optional().openapi({
        description:
          "Code-specific, machine-readable context (see each operation).",
      }),
    }),
  })
  .openapi("ErrorResponse");

// ---------------------------------------------------------------------------------------------
// Products

/** A catalogue product with its current price and stock (component `Product`). */
export const ProductSchema = z
  .strictObject({
    id: z.string().openapi({ example: "classic-tee" }),
    name: z.string().openapi({ example: "Classic Cotton T-Shirt" }),
    priceCents: Cents("Current unit price.", 1999),
    inventory: z
      .int()
      .min(0)
      .openapi({ description: "Units currently available.", example: 100 }),
  })
  .openapi("Product");

/** Response of `GET /products`. */
export const ProductListSchema = z
  .strictObject({ products: z.array(ProductSchema) })
  .openapi("ProductList");

// ---------------------------------------------------------------------------------------------
// Carts

/** One cart line priced at the product's current price, with a stock flag (component `CartItem`). */
export const CartItemSchema = z
  .strictObject({
    productId: z.string().openapi({ example: "classic-tee" }),
    name: z.string().openapi({ example: "Classic Cotton T-Shirt" }),
    unitPriceCents: Cents(
      "The product's *current* price, which checkout will charge.",
      1999,
    ),
    quantity: z.int().min(1).openapi({ example: 3 }),
    lineTotalCents: Cents("unitPriceCents × quantity.", 5997),
    availableInventory: z.int().min(0).openapi({ example: 100 }),
    inStock: z.boolean().openapi({
      description:
        "false when current stock no longer covers this line; checkout would be rejected.",
    }),
  })
  .openapi("CartItem");

/** A cart with live-priced lines and subtotal (component `Cart`). */
export const CartSchema = z
  .strictObject({
    id: Uuid("16f82ac1-fa1e-48b4-b560-a6054a11a613"),
    status: z
      .enum(["open", "checked_out"])
      .openapi({ description: "A checked-out cart can no longer change." }),
    orderId: Uuid("ff9d6ccc-d173-420c-a0ab-06ee637cfd95").nullable().openapi({
      description: "The order created from this cart, once checked out.",
    }),
    currency: Currency,
    items: z.array(CartItemSchema),
    itemCount: z
      .int()
      .min(0)
      .openapi({ description: "Sum of quantities.", example: 3 }),
    subtotalCents: Cents("Sum of line totals at current prices.", 5997),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .openapi("Cart");

// ---------------------------------------------------------------------------------------------
// Orders

/** One purchased line, frozen at checkout (component `OrderItem`). */
export const OrderItemSchema = z
  .strictObject({
    productId: z.string().openapi({ example: "denim-jacket" }),
    productName: z.string().openapi({
      description: "Product name at the time of purchase.",
      example: "Denim Jacket",
    }),
    unitPriceCents: Cents("Price charged per unit at checkout.", 7950),
    quantity: z.int().min(1).openapi({ example: 1 }),
    lineTotalCents: Cents("unitPriceCents × quantity.", 7950),
  })
  .openapi("OrderItem");

/** The coupon applied to an order and the amount it took off (component `OrderDiscount`). */
export const OrderDiscountSchema = z
  .strictObject({
    couponCode: z.string().openapi({ example: "SAVE10-ZSSZY7WF" }),
    percent: z.int().min(1).max(100).openapi({ example: 10 }),
    amountCents: Cents(
      "round_half_up(subtotal × percent / 100), capped at the subtotal.",
      795,
    ),
  })
  .openapi("OrderDiscount");

/** A placed order: line snapshot, subtotal, discount and total (component `Order`). */
export const OrderSchema = z
  .strictObject({
    id: Uuid("ff9d6ccc-d173-420c-a0ab-06ee637cfd95"),
    orderNumber: z.int().min(1).openapi({
      description: "1-based sequence of placed orders.",
      example: 3,
    }),
    cartId: Uuid("c3399e61-a426-421a-be7b-b77275e2f63b"),
    status: z.literal("placed"),
    currency: Currency,
    items: z
      .array(OrderItemSchema)
      .openapi({ description: "Immutable snapshot taken at checkout." }),
    subtotalCents: Cents("Sum of line totals.", 7950),
    discount: OrderDiscountSchema.nullable().openapi({
      description: "null when no coupon was used.",
    }),
    discountCents: Cents("Discount applied (0 without a coupon).", 795),
    totalCents: Cents("subtotalCents − discountCents. Never negative.", 7155),
    createdAt: Timestamp,
  })
  .openapi("Order");

/** Response of `GET /admin/orders`. */
export const OrderListSchema = z
  .strictObject({ orders: z.array(OrderSchema) })
  .openapi("OrderList");

// ---------------------------------------------------------------------------------------------
// Coupons and rewards

/** A milestone coupon with its derived status (component `Coupon`). */
export const CouponSchema = z
  .strictObject({
    code: z.string().openapi({ example: "SAVE10-ZSSZY7WF" }),
    kind: z.enum(["milestone", "manual"]).openapi({
      description:
        "`milestone`: earned every n orders. `manual`: issued by an admin.",
    }),
    milestone: z.int().min(1).nullable().openapi({
      description:
        "Order count (a multiple of n) that earned this coupon; null for manual coupons.",
      example: 5,
    }),
    discountPercent: z
      .int()
      .min(1)
      .max(100)
      .openapi({ description: "x, snapshotted at generation.", example: 10 }),
    status: z.enum(["available", "redeemed"]),
    createdAt: Timestamp,
    redeemedOrderId: Uuid("ff9d6ccc-d173-420c-a0ab-06ee637cfd95").nullable(),
    redeemedAt: Timestamp.nullable(),
  })
  .openapi("Coupon");

/** Response of `GET /admin/coupons`. */
export const CouponListSchema = z
  .strictObject({ coupons: z.array(CouponSchema) })
  .openapi("CouponList");

/** Milestone progress and coupon-generation eligibility (component `RewardsStatus`). */
export const RewardsStatusSchema = z
  .strictObject({
    nthOrder: z.int().min(1).openapi({
      description: "n: every nth placed order reaches a milestone.",
      example: 5,
    }),
    discountPercent: z.int().min(1).max(100).openapi({
      description: "x: discount of newly generated coupons.",
      example: 10,
    }),
    ordersPlaced: z.int().min(0).openapi({ example: 7 }),
    latestMilestone: z.int().min(0).openapi({
      description: "floor(ordersPlaced / n) × n; 0 if none reached.",
      example: 5,
    }),
    latestMilestoneRewarded: z.boolean(),
    eligibleForGeneration: z.boolean().openapi({
      description: "Whether POST /admin/coupons would generate a coupon now.",
    }),
    ordersUntilNextMilestone: z.int().min(1).openapi({ example: 3 }),
  })
  .openapi("RewardsStatus");

// ---------------------------------------------------------------------------------------------
// Report

/** Response of `GET /admin/report`: sales, revenue, coupon counts and reward status (component `SalesReport`). */
export const SalesReportSchema = z
  .strictObject({
    generatedAt: Timestamp,
    currency: Currency,
    totalOrders: z.int().min(0).openapi({ example: 3 }),
    products: z.array(
      z
        .strictObject({
          productId: z.string().openapi({ example: "classic-tee" }),
          name: z.string().openapi({ example: "Classic Cotton T-Shirt" }),
          quantitySold: z.int().min(0).openapi({ example: 3 }),
          grossRevenueCents: Cents("Σ line totals for this product.", 5997),
        })
        .openapi("ProductSales"),
    ),
    revenue: z
      .strictObject({
        grossCents: Cents("Σ order subtotals (before discounts).", 15197),
        discountCents: Cents("Σ order discounts.", 795),
        netCents: Cents("Σ order totals = gross − discounts.", 14402),
      })
      .openapi("Revenue"),
    coupons: z
      .strictObject({
        generated: z.int().min(0).openapi({ example: 1 }),
        available: z.int().min(0).openapi({ example: 0 }),
        redeemed: z.int().min(0).openapi({ example: 1 }),
        byKind: z
          .strictObject({
            milestone: z.int().min(0).openapi({
              description: "Earned by order milestones.",
              example: 1,
            }),
            manual: z.int().min(0).openapi({
              description: "Issued manually by an admin.",
              example: 0,
            }),
          })
          .openapi({
            description: "How many of the generated coupons are of each kind.",
          }),
      })
      .openapi("CouponCounts"),
    rewards: RewardsStatusSchema,
  })
  .openapi("SalesReport");

// ---------------------------------------------------------------------------------------------
// Health

/** Response of `GET /`. */
export const HelloSchema = z
  .strictObject({ message: z.string().openapi({ example: "Hello, World!" }) })
  .openapi("Hello");
/** Response of `GET /health`: the service and its database are reachable. */
export const HealthSchema = z
  .strictObject({ status: z.literal("ok"), database: z.literal("ok") })
  .openapi("Health");

/** API view of a product. Returned by the product service. */
export type ProductView = z.infer<typeof ProductSchema>;
/** API view of a cart. Returned by the cart service. */
export type CartView = z.infer<typeof CartSchema>;
/** API view of an order. Returned by the order and checkout services. */
export type OrderView = z.infer<typeof OrderSchema>;
/** API view of a coupon. Returned by the coupon service. */
export type CouponView = z.infer<typeof CouponSchema>;
/** Milestone status, part of the report. Computed by the coupon service. */
export type RewardsStatus = z.infer<typeof RewardsStatusSchema>;
/** API view of the sales report. Returned by the report service. */
export type SalesReport = z.infer<typeof SalesReportSchema>;
