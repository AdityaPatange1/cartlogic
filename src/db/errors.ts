/**
 * The database was too busy to take the write lock in time. Nothing was applied, so it's safe
 * to retry. The HTTP layer turns it into `503 SERVICE_BUSY`.
 */
export class DatabaseBusyError extends Error {
  /**
   * Create the error.
   *
   * @param options - Error options.
   * @param options.cause - The original SQLite error.
   */
  constructor(options?: { cause?: unknown }) {
    super(
      "Database is busy; the operation was not applied and can be retried",
      options,
    );
    this.name = "DatabaseBusyError";
  }
}
