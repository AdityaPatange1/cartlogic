/**
 * Applies the numbered SQL files in `migrations/`, once each, in order.
 */
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./index.ts";

/** Top-level `migrations/` folder; the same relative path works from `src/` and `dist/`. */
export const MIGRATIONS_DIR = path.resolve(
  import.meta.dirname,
  "../../migrations",
);

/**
 * Apply any `NNN_name.sql` files not yet recorded in `schema_migrations`.
 * Each runs in its own locked transaction and re-checks first, so instances starting together
 * apply each migration exactly once. Never edit a migration that has shipped; add a new one.
 *
 * Foreign-key enforcement is off while migrating (SQLite's recipe for rebuilding a table), and
 * each migration must leave `PRAGMA foreign_key_check` clean before it commits.
 *
 * @param db - The connection.
 * @param dir - Folder of `.sql` files.
 * @returns The files applied by this call.
 * @throws Error If a migration's SQL fails or breaks a foreign key (it's rolled back and not recorded).
 */
export function runMigrations(db: DB, dir: string = MIGRATIONS_DIR): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".sql"))
        .sort()
    : [];
  const isApplied = db.prepare(
    "SELECT 1 FROM schema_migrations WHERE name = ?",
  );
  const record = db.prepare("INSERT INTO schema_migrations (name) VALUES (?)");

  const applied: string[] = [];
  const foreignKeysWereOn = db.pragma("foreign_keys", { simple: true }) === 1;
  db.pragma("foreign_keys = OFF"); // can only be changed outside a transaction
  try {
    for (const file of files) {
      if (isApplied.get(file)) continue; // cheap pre-check without taking the write lock
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      db.transaction(() => {
        if (isApplied.get(file)) return; // another process won the race
        db.exec(sql);
        const broken = db.pragma("foreign_key_check") as unknown[];
        if (broken.length > 0) {
          throw new Error(
            `Migration ${file} leaves ${broken.length} foreign key violation(s)`,
          );
        }
        record.run(file);
        applied.push(file);
      }).immediate();
    }
  } finally {
    if (foreignKeysWereOn) db.pragma("foreign_keys = ON");
  }
  return applied;
}
