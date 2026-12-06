import { AppError } from './errors.ts';

/** Upper bound on a single cart line. Catches typos and keeps money arithmetic far from overflow. */
export const MAX_LINE_QUANTITY = 1000;

type Body = Record<string, unknown>;

function fail(field: string, message: string): never {
  throw new AppError('VALIDATION_ERROR', message, { field });
}

/**
 * Parse a JSON request body as an object that contains only `allowed` keys. Unknown keys are
 * rejected rather than ignored. A typo such as `coupon` instead of `couponCode` would otherwise be
 * dropped silently, and the customer would be charged full price.
 */
export function parseBody(body: unknown, allowed: readonly string[], { optional = false } = {}): Body {
  if (body === undefined || body === null) {
    if (optional) return {};
    throw new AppError('VALIDATION_ERROR', 'Request body must be a JSON object', { field: null });
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'Request body must be a JSON object', { field: null });
  }
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unknown field(s): ${unknown.join(', ')}`, {
      field: unknown[0],
      unknownFields: unknown,
      allowedFields: allowed,
    });
  }
  return body as Body;
}

export function requireString(body: Body, field: string): string {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') fail(field, `${field} must be a non-empty string`);
  return value.trim();
}

export function optionalString(body: Body, field: string): string | undefined {
  if (body[field] === undefined || body[field] === null) return undefined;
  return requireString(body, field);
}

/** A cart line quantity: a JSON integer in [1, MAX_LINE_QUANTITY]. Numeric strings are rejected. */
export function requireQuantity(body: Body, field = 'quantity'): number {
  const value = body[field];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_LINE_QUANTITY) {
    fail(field, `${field} must be an integer between 1 and ${MAX_LINE_QUANTITY}`);
  }
  return value;
}

export function optionalNonNegativeInt(body: Body, field: string): number | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(field, `${field} must be a non-negative integer`);
  }
  return value;
}
