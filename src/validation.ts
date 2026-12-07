/**
 * Request body validation: runs a Zod schema from src/api/requests.ts and translates failures into
 * the API's `VALIDATION_ERROR` contract.
 */
import type { z } from 'zod';
import { AppError } from './errors.ts';

export { MAX_LINE_QUANTITY } from './api/requests.ts';

/**
 * List the fields an object schema accepts, for the "unknown field" error details.
 *
 * @param schema - The body schema.
 * @returns The schema's field names, or `undefined` for non-object schemas.
 */
function allowedFields(schema: z.ZodType): string[] | undefined {
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape) : undefined;
}

/**
 * Translate a Zod failure into the API's `VALIDATION_ERROR` contract.
 *
 * The *first* issue decides the message and `details.field`. Every issue is listed in
 * `details.issues` as `{ path, message }`. Unknown fields also report `unknownFields` and
 * `allowedFields`. A non-object body (or a missing required body) is reported with `field: null`.
 *
 * @param error - The Zod error from `safeParse`.
 * @param schema - The schema that rejected the body (used for `allowedFields`).
 * @returns The AppError to throw (status 400).
 */
function toValidationError(error: z.ZodError, schema: z.ZodType): AppError {
  const issues = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  const first = error.issues[0];

  if (first?.code === 'unrecognized_keys') {
    return new AppError('VALIDATION_ERROR', `Unknown field(s): ${first.keys.join(', ')}`, {
      field: first.keys[0],
      unknownFields: first.keys,
      allowedFields: allowedFields(schema),
      issues,
    });
  }
  if (first?.code === 'invalid_type' && first.path.length === 0) {
    return new AppError('VALIDATION_ERROR', 'Request body must be a JSON object', { field: null, issues });
  }
  const field = first && first.path.length > 0 ? first.path.join('.') : null;
  return new AppError('VALIDATION_ERROR', first?.message ?? 'Invalid request body', { field, issues });
}

/**
 * Validate a JSON request body against its Zod schema (the same schema that documents it in the
 * OpenAPI spec) and return the parsed, typed value.
 *
 * @example
 * const { productId, quantity } = parseBody(AddItemRequest, req.body);
 * const { couponCode } = parseBody(CheckoutRequest, req.body, { optional: true });
 *
 * @param schema - Body schema from src/api/requests.ts.
 * @param body - The parsed JSON body (`req.body`). It is `undefined` when no JSON body was sent.
 * @param options - Parsing options.
 * @param options.optional - Treat a missing body as `{}` (for operations whose body may be omitted).
 * @returns The validated body, with strings trimmed per the schema.
 * @throws AppError `VALIDATION_ERROR` (400) when the body doesn't match the schema, including unknown fields.
 */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown, { optional = false } = {}): z.output<S> {
  const input = body === undefined && optional ? {} : body;
  const result = schema.safeParse(input);
  if (!result.success) throw toValidationError(result.error, schema);
  return result.data;
}
