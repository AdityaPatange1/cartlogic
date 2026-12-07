/**
 * Transaction helpers behind `store.write` and `store.read`.
 */
import { DatabaseBusyError } from "./errors.ts";
import type { DB } from "./index.ts";

/**
 * Is this SQLite's "couldn't get the lock in time" error?
 *
 * @param err - Anything thrown by better-sqlite3.
 * @returns True for SQLITE_BUSY / SQLITE_LOCKED.
 */
function isBusy(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "SQLITE_BUSY" || code === "SQLITE_LOCKED";
}

/**
 * Run `fn` holding the write lock from the start (`BEGIN IMMEDIATE`).
 * Nothing can change between our checks and our writes; any throw rolls everything back.
 *
 * @param db - The connection.
 * @param fn - Synchronous work to run atomically.
 * @returns Whatever `fn` returns.
 * @throws DatabaseBusyError If the lock isn't free within the busy timeout. Nothing was applied.
 */
export function writeTransaction<T>(db: DB, fn: () => T): T {
  try {
    return db.transaction(fn).immediate();
  } catch (err) {
    if (isBusy(err)) throw new DatabaseBusyError({ cause: err });
    throw err;
  }
}

/**
 * Run `fn` against one consistent snapshot. Doesn't block writers.
 *
 * @param db - The connection.
 * @param fn - Synchronous, read-only work.
 * @returns Whatever `fn` returns.
 */
export function readTransaction<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).deferred();
}
