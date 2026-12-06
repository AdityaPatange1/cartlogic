import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './index.ts';

/**
 * Migrations live in the top-level `migrations/` directory so the same relative path resolves
 * from both `src/db/` (dev, tests) and `dist/db/` (compiled build).
 */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

/**
 * Apply every `NNN_name.sql` file in the migrations directory that has not been applied yet,
 * in filename order. Each migration runs in its own transaction. Returns the files applied.
 */
export function runMigrations(db: DB, dir: string = MIGRATIONS_DIR): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').pluck().all() as string[]);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
  const record = db.prepare('INSERT INTO schema_migrations (name) VALUES (?)');

  const pending = files.filter((f) => !applied.has(f));
  for (const file of pending) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      record.run(file);
    })();
  }
  return pending;
}
