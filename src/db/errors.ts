/**
 * Errors raised by the database layer. They describe storage conditions, not HTTP semantics, so
 * `src/db` never depends on the API's error model.
 */

/**
 * Raised when SQLite's write lock could not be acquired within the busy timeout. The operation had
 * no effect and is safe to retry. The HTTP layer maps it to `503 SERVICE_BUSY` with `Retry-After: 1`.
 */
export class DatabaseBusyError extends Error {
  /**
   * Create the error.
   *
   * @param options - Standard error options.
   * @param options.cause - The original SQLite error, kept for logs and debugging.
   */
  constructor(options?: { cause?: unknown }) {
    super('Database is busy; the operation was not applied and can be retried', options);
    this.name = 'DatabaseBusyError';
  }
}
