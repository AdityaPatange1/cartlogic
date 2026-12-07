/**
 * The API's error model: stable error codes, their HTTP statuses, the AppError type that services
 * throw, and the `invariant` helper for "can't happen" conditions.
 */

/**
 * Every error the API can return, mapped to its HTTP status. Codes are stable identifiers that
 * clients branch on. Each code maps to exactly one HTTP status, so the pair stays consistent
 * everywhere (the OpenAPI document and contract checks are derived from this table).
 */
export const ERROR_STATUS = {
  // 400: the request itself is malformed
  INVALID_JSON: 400,
  VALIDATION_ERROR: 400,
  // 404: a referenced resource does not exist
  NOT_FOUND: 404,
  PRODUCT_NOT_FOUND: 404,
  CART_NOT_FOUND: 404,
  CART_ITEM_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  // 409: valid request, but it conflicts with current state
  ITEM_ALREADY_IN_CART: 409,
  CART_ALREADY_CHECKED_OUT: 409,
  INSUFFICIENT_INVENTORY: 409,
  COUPON_ALREADY_REDEEMED: 409,
  MILESTONE_NOT_REACHED: 409,
  MILESTONE_ALREADY_REWARDED: 409,
  // 422: well-formed request that cannot be processed as given
  CART_EMPTY: 422,
  COUPON_NOT_FOUND: 422,
  // 5xx
  INTERNAL_ERROR: 500,
  SERVICE_BUSY: 503,
} as const;

/** Any API error code, e.g. `CART_NOT_FOUND`. */
export type ErrorCode = keyof typeof ERROR_STATUS;

/**
 * A client-facing failure. Services throw it, and the HTTP error handler renders it as
 * `{ error: { code, message, details? } }` with the code's status. Throwing it inside a unit of work
 * also rolls that work back.
 *
 * @example
 * throw new AppError('INSUFFICIENT_INVENTORY', 'Not enough inventory to fulfil the cart', {
 *   items: [{ productId: 'limited-edition-print', requested: 3, available: 1 }],
 * });
 */
export class AppError extends Error {
  /** Stable, machine-readable code that clients branch on. */
  readonly code: ErrorCode;
  /** HTTP status, always `ERROR_STATUS[code]`. */
  readonly status: number;
  /** Optional machine-readable context, e.g. the shortfall per product. */
  readonly details: Record<string, unknown> | undefined;

  /**
   * Create a client-facing error.
   *
   * @param code - The error code. Its HTTP status is derived from it.
   * @param message - Human-readable explanation (clients must not parse it).
   * @param details - Optional machine-readable context for the client.
   */
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = details;
  }
}

/**
 * Assert an internal invariant: a condition that correct code guarantees. A failure is a bug, never
 * a client error. It throws a plain Error, which rolls back any surrounding unit of work and
 * surfaces as a 500, rather than letting corrupt state be committed.
 *
 * @param condition - Must be truthy. TypeScript narrows it afterwards.
 * @param message - What was expected, for logs.
 * @throws Error `Invariant violated: …` when `condition` is falsy.
 */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invariant violated: ${message}`);
}
