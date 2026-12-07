/**
 * The API's error codes and the error type services throw.
 */

/** Every API error code and its HTTP status. Clients branch on the code. */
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
  COUPON_CODE_TAKEN: 409,
  MILESTONE_NOT_REACHED: 409,
  MILESTONE_ALREADY_REWARDED: 409,
  // 422: well-formed request that cannot be processed as given
  CART_EMPTY: 422,
  COUPON_NOT_FOUND: 422,
  // 5xx
  INTERNAL_ERROR: 500,
  SERVICE_BUSY: 503,
} as const;

/** An API error code, e.g. `CART_NOT_FOUND`. */
export type ErrorCode = keyof typeof ERROR_STATUS;

/**
 * An error the client should see. Rendered as `{ error: { code, message, details? } }`
 * with the code's status. Throwing it inside `store.write` also rolls the work back.
 */
export class AppError extends Error {
  /** What went wrong, as a stable code. */
  readonly code: ErrorCode;
  /** HTTP status for the code. */
  readonly status: number;
  /** Extra machine-readable context, e.g. which items are short. */
  readonly details: Record<string, unknown> | undefined;

  /**
   * Create the error.
   *
   * @param code - Error code; sets the status.
   * @param message - Human-readable message.
   * @param details - Optional extra context.
   */
  constructor(
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = details;
  }
}

/**
 * Assert something correct code guarantees. Failing means a bug: it throws, rolls back any
 * transaction, and the client gets a 500.
 *
 * @param condition - Must be truthy.
 * @param message - What was expected.
 * @throws Error If the condition is falsy.
 */
export function invariant(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(`Invariant violated: ${message}`);
}
