/**
 * Transaction primitives used by the DataStore's units of work. They are the only place that
 * opens SQLite transactions for application work.
 */
import { DatabaseBusyError } from './errors.ts';
import type { DB } from './index.ts';

/**
 * Tell whether an error is SQLite's "couldn't get the lock in time" (`SQLITE_BUSY` or `SQLITE_LOCKED`).
 *
 * @param err - Anything thrown by better-sqlite3.
 * @returns `true` for lock-timeout errors, otherwise `false`.
 */
function isBusy(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED';
}

/**
 * Run `fn` in a write transaction that takes SQLite's write lock up front (`BEGIN IMMEDIATE`).
 *
 * Every read inside `fn` therefore sees state that no other connection or process can change until
 * we commit, so "check then write" logic inside the transaction is race-free. Any thrown error
 * (business rule or bug) rolls the whole transaction back: no partial orders, no lost coupons, no
 * half-decremented inventory.
 *
 * If the lock cannot be acquired within `busy_timeout`, a DatabaseBusyError is thrown.
 *
 * @param db - Connection to run the transaction on.
 * @param fn - The unit of work. Must be synchronous: better-sqlite3 transactions cannot span `await`.
 * @returns Whatever `fn` returns, after a successful commit.
 * @throws DatabaseBusyError When the write lock can't be acquired within the busy timeout. Nothing was applied.
 * @throws Error Anything `fn` throws, rethrown after the rollback.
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
 * Run `fn` in a (deferred) read transaction, so every query inside sees one consistent snapshot.
 * Under WAL, readers neither block nor are blocked by the writer.
 *
 * @param db - Connection to run the transaction on.
 * @param fn - Read-only work. Must be synchronous.
 * @returns Whatever `fn` returns.
 * @throws Error Anything `fn` throws.
 */
export function readTransaction<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).deferred();
}
