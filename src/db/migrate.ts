/**
 * Schema migration runner: applies numbered SQL files from the top-level `migrations/` directory
 * exactly once each, in order, safely even when several application instances start together.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './index.ts';

/**
 * Migrations live in the top-level `migrations/` directory so the same relative path resolves
 * from both `src/db/` (dev, tests) and `dist/db/` (compiled build).
 */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

/**
 * Apply every `NNN_name.sql` file in `dir` that has not been applied yet, in filename order.
 *
 * Applied migrations are recorded in the `schema_migrations` table (created on first run). Each
 * migration runs in its own `BEGIN IMMEDIATE` transaction and re-checks `schema_migrations` after
 * taking the write lock. Several processes can therefore start against the same database file at
 * once: exactly one applies each migration, and the others wait and then skip it. A failing
 * migration rolls back completely and is not recorded. Migrations are append-only: never edit a
 * file that has already been applied.
 *
 * @param db - Open connection to migrate.
 * @param dir - Directory containing the `.sql` files. Defaults to the project's `migrations/`.
 * @returns The file names this call applied (empty when the schema was already current).
 * @throws Error When a migration's SQL fails. That migration and everything after it are left unapplied.
 */
export function runMigrations(db: DB, dir: string = MIGRATIONS_DIR): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
  const isApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?');
  const record = db.prepare('INSERT INTO schema_migrations (name) VALUES (?)');

  const applied: string[] = [];
  for (const file of files) {
    if (isApplied.get(file)) continue; // cheap pre-check without taking the write lock
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    db.transaction(() => {
      if (isApplied.get(file)) return; // another process won the race
      db.exec(sql);
      record.run(file);
      applied.push(file);
    }).immediate();
  }
  return applied;
}
