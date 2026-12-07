import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.ts';

describe('runMigrations', () => {
  let dir: string;
  let db: Database.Database;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cartlogic-migrations-'));
    db = new Database(':memory:');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('applies pending migrations in order exactly once', () => {
    fs.writeFileSync(path.join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER PRIMARY KEY);');
    fs.writeFileSync(path.join(dir, '002_b.sql'), 'CREATE TABLE b (id INTEGER PRIMARY KEY);');

    expect(runMigrations(db, dir)).toEqual(['001_a.sql', '002_b.sql']);
    expect(runMigrations(db, dir)).toEqual([]);
  });

  it('rolls back a failing migration without recording it', () => {
    fs.writeFileSync(path.join(dir, '001_bad.sql'), 'CREATE TABLE ok (id INTEGER); NOT VALID SQL;');

    expect(() => runMigrations(db, dir)).toThrow();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ok'").all();
    expect(tables).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) FROM schema_migrations').pluck().get()).toBe(0);
  });

  it('resolves the top-level migrations directory', () => {
    expect(MIGRATIONS_DIR).toBe(path.resolve(import.meta.dirname, '../migrations'));
    expect(fs.existsSync(MIGRATIONS_DIR)).toBe(true);
  });

  it('rejects a migration that leaves broken foreign keys, and restores enforcement', () => {
    db.pragma('foreign_keys = ON');
    fs.writeFileSync(path.join(dir, '001_parent.sql'), 'CREATE TABLE parent (id INTEGER PRIMARY KEY);');
    fs.writeFileSync(
      path.join(dir, '002_orphan.sql'),
      'CREATE TABLE child (parent_id INTEGER REFERENCES parent (id)); INSERT INTO child VALUES (42);',
    );

    expect(() => runMigrations(db, dir)).toThrow(/foreign key violation/);
    expect(db.prepare('SELECT name FROM schema_migrations').pluck().all()).toEqual(['001_parent.sql']);
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'child'").get()).toBeUndefined();
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
