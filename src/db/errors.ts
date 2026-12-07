/**
 * Raised when SQLite's write lock could not be acquired within the busy timeout. The operation had
 * no effect and is safe to retry. The HTTP layer maps it to 503 SERVICE_BUSY.
 */
export class DatabaseBusyError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Database is busy; the operation was not applied and can be retried', options);
    this.name = 'DatabaseBusyError';
  }
}
