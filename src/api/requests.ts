/**
 * Request body schemas. Each validates input and documents it in the spec.
 * Bodies are strict: unknown fields are rejected, not ignored.
 */
import { z } from "./zod.ts";

/** Upper bound on a single cart line. Catches typos and keeps money arithmetic far from overflow. */
export const MAX_LINE_QUANTITY = 1000;

/** One message for every bad quantity. */
const QUANTITY_MESSAGE = `quantity must be an integer between 1 and ${MAX_LINE_QUANTITY}`;

/** A cart line quantity: a JSON integer in [1, MAX_LINE_QUANTITY]. Numeric strings are rejected. */
const Quantity = z
  .int({ error: QUANTITY_MESSAGE })
  .min(1, { error: QUANTITY_MESSAGE })
  .max(MAX_LINE_QUANTITY, { error: QUANTITY_MESSAGE })
  .openapi({
    description: "Units of the product in this cart line.",
    example: 2,
  });

/** A non-empty product id. */
const ProductIdField = z
  .string({ error: "productId must be a non-empty string" })
  .trim()
  .min(1, { error: "productId must be a non-empty string" })
  .openapi({ description: "Product id (slug).", example: "classic-tee" });

/**
 * A non-negative integer field.
 *
 * @param field - Field name for the message.
 * @returns The schema.
 */
const NonNegativeInt = (field: string) =>
  z
    .int({ error: `${field} must be a non-negative integer` })
    .min(0, { error: `${field} must be a non-negative integer` });

/** Body for operations that take no input (`POST /carts`, `POST /admin/coupons`). Any field is rejected. */
export const EmptyBody = z.strictObject({}).openapi("EmptyBody", {
  description:
    "This operation takes no fields. The body may be omitted or be `{}`.",
});

/** Body of `POST /carts/:cartId/items`: which product to add, and how many. */
export const AddItemRequest = z
  .strictObject({ productId: ProductIdField, quantity: Quantity })
  .openapi("AddItemRequest");

/** Body of `PATCH /carts/:cartId/items/:productId`: the line's new absolute quantity. */
export const UpdateItemRequest = z
  .strictObject({ quantity: Quantity })
  .openapi("UpdateItemRequest");

/** `POST /carts/:cartId/checkout` body: an optional coupon. A typo'd field is an error, not a silent full-price order. */
export const CheckoutRequest = z
  .strictObject({
    couponCode: z
      .string({ error: "couponCode must be a non-empty string" })
      .trim()
      .min(1, { error: "couponCode must be a non-empty string" })
      .optional()
      .openapi({
        description:
          "Optional coupon to redeem. Case-insensitive; surrounding whitespace is ignored.",
        example: "SAVE10-ZSSZY7WF",
      }),
  })
  .openapi("CheckoutRequest", {
    description:
      "The body may be omitted entirely for a checkout without a coupon.",
  });

/** Message for an invalid coupon percentage. */
const PERCENT_MESSAGE = "discountPercent must be an integer between 1 and 100";

/** Message for an invalid custom coupon code. */
const CODE_MESSAGE =
  "code must be 3–32 letters, digits or hyphens, starting with a letter or digit";

/** `POST /admin/coupons/manual` body: the percent off (required) and an optional custom code. */
export const CreateManualCouponRequest = z
  .strictObject({
    discountPercent: z
      .int({ error: PERCENT_MESSAGE })
      .min(1, { error: PERCENT_MESSAGE })
      .max(100, { error: PERCENT_MESSAGE })
      .openapi({ description: "Percent off the order subtotal.", example: 20 }),
    code: z
      .string({ error: CODE_MESSAGE })
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/, { error: CODE_MESSAGE })
      .optional()
      .openapi({
        description: "Custom code (case-insensitive). Omit for a random one.",
        example: "WELCOME20",
      }),
  })
  .openapi("CreateManualCouponRequest");

/** `PATCH /admin/products/:productId` body: new price and/or stock. */
export const UpdateProductRequest = z
  .strictObject({
    priceCents: NonNegativeInt("priceCents").optional().openapi({
      description: "New current unit price in cents.",
      example: 1500,
    }),
    inventory: NonNegativeInt("inventory")
      .optional()
      .openapi({ description: "New absolute inventory level.", example: 10 }),
  })
  .refine((b) => b.priceCents !== undefined || b.inventory !== undefined, {
    error: "Provide priceCents and/or inventory",
  })
  .openapi("UpdateProductRequest", {
    description: "At least one of `priceCents` or `inventory` is required.",
    minProperties: 1,
  });
