import { z } from './zod.ts';

/** Upper bound on a single cart line. Catches typos and keeps money arithmetic far from overflow. */
export const MAX_LINE_QUANTITY = 1000;

const QUANTITY_MESSAGE = `quantity must be an integer between 1 and ${MAX_LINE_QUANTITY}`;

/** A cart line quantity: a JSON integer in [1, MAX_LINE_QUANTITY]. Numeric strings are rejected. */
const Quantity = z
  .int({ error: QUANTITY_MESSAGE })
  .min(1, { error: QUANTITY_MESSAGE })
  .max(MAX_LINE_QUANTITY, { error: QUANTITY_MESSAGE })
  .openapi({ description: 'Units of the product in this cart line.', example: 2 });

const ProductIdField = z
  .string({ error: 'productId must be a non-empty string' })
  .trim()
  .min(1, { error: 'productId must be a non-empty string' })
  .openapi({ description: 'Product id (slug).', example: 'classic-tee' });

const NonNegativeInt = (field: string) =>
  z.int({ error: `${field} must be a non-negative integer` }).min(0, { error: `${field} must be a non-negative integer` });

/*
 * Request bodies are strict objects: unknown fields are rejected, not ignored. A typo such as
 * `coupon` instead of `couponCode` would otherwise be dropped silently, and the customer would be
 * charged full price.
 */

export const EmptyBody = z.strictObject({}).openapi('EmptyBody', {
  description: 'This operation takes no fields. The body may be omitted or be `{}`.',
});

export const AddItemRequest = z
  .strictObject({ productId: ProductIdField, quantity: Quantity })
  .openapi('AddItemRequest');

export const UpdateItemRequest = z.strictObject({ quantity: Quantity }).openapi('UpdateItemRequest');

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
