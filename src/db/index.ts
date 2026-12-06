import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrate.ts';

export type DB = Database.Database;

const BUSY_TIMEOUT_MS = 5000;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Switch to WAL mode. Converting a brand-new file needs an exclusive lock, and SQLite can report
 * SQLITE_BUSY for this without going through the busy handler when several processes open the same
 * new database at once (found by the multi-instance startup test). Retry with a short, bounded
 * backoff. WAL mode is persistent, so later opens are a cheap no-op.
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
 * Open a SQLite database, apply pragmas and run pending migrations.
 * Pass ':memory:' for an isolated, throwaway database (used by tests).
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
