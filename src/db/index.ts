/**
 * Database driver bootstrap: opens the SQLite connection, applies the pragmas the concurrency
 * strategy relies on, and runs pending migrations. This is the only module that constructs a
 * better-sqlite3 `Database`.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrate.ts';

/** An open better-sqlite3 connection. Only the `src/db` layer may use it directly. */
export type DB = Database.Database;

/**
 * How long a connection waits for another connection's lock before giving up, in milliseconds.
 * It bounds the wait for the write lock (after which writes fail with DatabaseBusyError, then a 503)
 * and the WAL conversion retry window.
 */
const BUSY_TIMEOUT_MS = 5000;

/**
 * Block the current thread for `ms` milliseconds without spinning the CPU.
 *
 * Used only for the WAL-conversion retry backoff during startup, where the whole open sequence is
 * synchronous anyway.
 *
 * @param ms - Milliseconds to sleep.
 */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Switch the database to write-ahead logging, so readers never block the writer and vice versa.
 *
 * Converting a brand-new file needs an exclusive lock, and SQLite can report `SQLITE_BUSY` for this
 * without going through the busy handler when several processes open the same new database at once
 * (found by the multi-instance startup test). This retries with a short, jittered backoff for up to
 * {@link BUSY_TIMEOUT_MS}. WAL mode is persistent, so later opens are a cheap no-op.
 *
 * @param db - The freshly opened connection.
 * @throws Error The SQLite error if the conversion is still busy after the timeout, or fails for another reason.
 */
function enableWal(db: DB): void {
  const deadline = Date.now() + BUSY_TIMEOUT_MS;
  for (;;) {
    try {
      db.pragma('journal_mode = WAL');
      return;
    } catch (err) {
      if ((err as { code?: string }).code !== 'SQLITE_BUSY' || Date.now() > deadline) throw err;
      sleepSync(10 + Math.floor(Math.random() * 20));
    }
  }
}

/**
 * Open (creating if needed) a SQLite database ready for the application.
 *
 * Steps:
 * 1. Create the parent directory for file databases.
 * 2. Set `busy_timeout`, so writers queue for the lock instead of failing immediately.
 * 3. Enable WAL ({@link enableWal}).
 * 4. Turn on foreign keys.
 * 5. Apply pending migrations ({@link runMigrations}), which is safe to run from several processes
 *    at once.
 *
 * @example
 * const db = openDatabase('./data/cartlogic.db'); // persistent
 * const testDb = openDatabase(':memory:');        // isolated and throwaway, used by tests
 *
 * @param databasePath - File path, or `:memory:` for a private in-memory database.
 * @returns The open, migrated connection. The caller owns it and must `close()` it.
 * @throws Error When the file can't be created or opened, or a migration fails (nothing partial is applied).
 */
export function openDatabase(databasePath: string): DB {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const db = new Database(databasePath, { timeout: BUSY_TIMEOUT_MS });
  db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`); // wait for locks instead of failing immediately
  enableWal(db); // readers never block the writer, and vice versa
  db.pragma('foreign_keys = ON');

  runMigrations(db);
  return db;
}
