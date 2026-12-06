/**
 * Every error the API can return. Codes are stable identifiers that clients branch on. Each code
 * maps to exactly one HTTP status, so the pair stays consistent everywhere.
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

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = details;
  }
}

/** Thrown when an internal invariant is violated. It always surfaces as a 500 and rolls back the transaction. */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invariant violated: ${message}`);
}
