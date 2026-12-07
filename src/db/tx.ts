import { DatabaseBusyError } from './errors.ts';
import type { DB } from './index.ts';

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
 */
export function writeTransaction<T>(db: DB, fn: () => T): T {
  try {
    return db.transaction(fn).immediate();
  } catch (err) {
    if (isBusy(err)) throw new DatabaseBusyError({ cause: err });
    throw err;
  }
}

/** Run `fn` in a read transaction so every query sees one consistent snapshot. */
export function readTransaction<T>(db: DB, fn: () => T): T {
  return db.transaction(fn).deferred();
}
