/**
 * Opens the SQLite database with the settings our concurrency story relies on, then migrates it.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "./migrate.ts";

/** An open better-sqlite3 connection. Only `src/db` should touch it. */
export type DB = Database.Database;

/** How long to wait for another connection's lock before giving up (ms). */
const BUSY_TIMEOUT_MS = 5000;

/**
 * Sleep without spinning the CPU. Only used during startup.
 *
 * @param ms - Milliseconds to sleep.
 */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Turn on WAL so readers and the writer don't block each other.
 * On a brand-new file, several processes racing here can get SQLITE_BUSY straight away
 * (the busy timeout doesn't apply), so retry briefly.
 *
 * @param db - The connection.
 * @throws Error If it's still busy after the timeout, or fails for another reason.
 */
function enableWal(db: DB): void {
  const deadline = Date.now() + BUSY_TIMEOUT_MS;
  for (;;) {
    try {
      db.pragma("journal_mode = WAL");
      return;
    } catch (err) {
      if (
        (err as { code?: string }).code !== "SQLITE_BUSY" ||
        Date.now() > deadline
      )
        throw err;
      sleepSync(10 + Math.floor(Math.random() * 20));
    }
  }
}

/**
 * Open (or create) the database: busy timeout, WAL, foreign keys, then pending migrations.
 *
 * @param databasePath - File path, or `:memory:` for a throwaway database.
 * @returns A ready connection. The caller closes it.
 */
export function openDatabase(databasePath: string): DB {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const db = new Database(databasePath, { timeout: BUSY_TIMEOUT_MS });
  db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`); // wait for locks instead of failing immediately
  enableWal(db); // readers never block the writer, and vice versa
  db.pragma("foreign_keys = ON");

  runMigrations(db);
  return db;
}
