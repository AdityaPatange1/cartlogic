/**
 * Request body schemas. Each one validates incoming JSON at runtime (via `parseBody`) and documents
 * the body in the OpenAPI spec, so the two can never disagree. Bodies are strict objects: unknown
 * fields are rejected, not ignored.
 */
import { z } from './zod.ts';

/** Upper bound on a single cart line. Catches typos and keeps money arithmetic far from overflow. */
export const MAX_LINE_QUANTITY = 1000;

/** The single validation message for every invalid quantity (wrong type, too small, too large). */
const QUANTITY_MESSAGE = `quantity must be an integer between 1 and ${MAX_LINE_QUANTITY}`;

/** A cart line quantity: a JSON integer in [1, MAX_LINE_QUANTITY]. Numeric strings are rejected. */
const Quantity = z
  .int({ error: QUANTITY_MESSAGE })
  .min(1, { error: QUANTITY_MESSAGE })
  .max(MAX_LINE_QUANTITY, { error: QUANTITY_MESSAGE })
  .openapi({ description: 'Units of the product in this cart line.', example: 2 });

/** A product id in a request body: a non-empty string, trimmed. Existence is checked by the service. */
const ProductIdField = z
  .string({ error: 'productId must be a non-empty string' })
  .trim()
  .min(1, { error: 'productId must be a non-empty string' })
  .openapi({ description: 'Product id (slug).', example: 'classic-tee' });

/**
 * Build a schema for a non-negative JSON integer field, with a field-specific error message.
 *
 * @param field - Field name, used in the validation message.
 * @returns A Zod integer schema with a minimum of 0.
 */
const NonNegativeInt = (field: string) =>
  z.int({ error: `${field} must be a non-negative integer` }).min(0, { error: `${field} must be a non-negative integer` });


/** Body for operations that take no input (`POST /carts`, `POST /admin/coupons`). Any field is rejected. */
export const EmptyBody = z.strictObject({}).openapi('EmptyBody', {
  description: 'This operation takes no fields. The body may be omitted or be `{}`.',
});

/** Body of `POST /carts/:cartId/items`: which product to add, and how many. */
export const AddItemRequest = z
  .strictObject({ productId: ProductIdField, quantity: Quantity })
  .openapi('AddItemRequest');

/** Body of `PATCH /carts/:cartId/items/:productId`: the line's new absolute quantity. */
export const UpdateItemRequest = z.strictObject({ quantity: Quantity }).openapi('UpdateItemRequest');

/**
 * Body of `POST /carts/:cartId/checkout`. It is optional, and only an optional coupon code may be
 * given. Rejecting unknown fields matters most here: a misspelt `coupon` field would otherwise mean
 * a silent full-price checkout.
 */
export const CheckoutRequest = z
  .strictObject({
    couponCode: z
      .string({ error: 'couponCode must be a non-empty string' })
      .trim()
      .min(1, { error: 'couponCode must be a non-empty string' })
      .optional()
      .openapi({
        description: 'Optional coupon to redeem. Case-insensitive; surrounding whitespace is ignored.',
        example: 'SAVE10-ZSSZY7WF',
      }),
  })
  .openapi('CheckoutRequest', { description: 'The body may be omitted entirely for a checkout without a coupon.' });

/** Body of `PATCH /admin/products/:productId`: new price and/or absolute inventory. At least one is required. */
export const UpdateProductRequest = z
  .strictObject({
    priceCents: NonNegativeInt('priceCents')
      .optional()
      .openapi({ description: 'New current unit price in cents.', example: 1500 }),
    inventory: NonNegativeInt('inventory')
      .optional()
      .openapi({ description: 'New absolute inventory level.', example: 10 }),
  })
  .refine((b) => b.priceCents !== undefined || b.inventory !== undefined, {
    error: 'Provide priceCents and/or inventory',
  })
  .openapi('UpdateProductRequest', {
    description: 'At least one of `priceCents` or `inventory` is required.',
    minProperties: 1,
  });
