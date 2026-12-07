import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, runMigrations } from "../src/db/migrate.ts";

const now = "2026-01-01T00:00:00.000Z";

describe("runMigrations", () => {
  let dir: string;
  let db: Database.Database;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cartlogic-migrations-"));
    db = new Database(":memory:");
  });

  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("applies pending migrations in order exactly once", () => {
    fs.writeFileSync(
      path.join(dir, "001_a.sql"),
      "CREATE TABLE a (id INTEGER PRIMARY KEY);",
    );
    fs.writeFileSync(
      path.join(dir, "002_b.sql"),
      "CREATE TABLE b (id INTEGER PRIMARY KEY);",
    );

    expect(runMigrations(db, dir)).toEqual(["001_a.sql", "002_b.sql"]);
    expect(runMigrations(db, dir)).toEqual([]);
  });

  it("rolls back a failing migration without recording it", () => {
    fs.writeFileSync(
      path.join(dir, "001_bad.sql"),
      "CREATE TABLE ok (id INTEGER); NOT VALID SQL;",
    );

    expect(() => runMigrations(db, dir)).toThrow();
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ok'",
      )
      .all();
    expect(tables).toEqual([]);
    expect(
      db.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get(),
    ).toBe(0);
  });

  it("resolves the top-level migrations directory", () => {
    expect(MIGRATIONS_DIR).toBe(
      path.resolve(import.meta.dirname, "../migrations"),
    );
    expect(fs.existsSync(MIGRATIONS_DIR)).toBe(true);
  });

  it("rejects a migration that leaves broken foreign keys, and restores enforcement", () => {
    db.pragma("foreign_keys = ON");
    fs.writeFileSync(
      path.join(dir, "001_parent.sql"),
      "CREATE TABLE parent (id INTEGER PRIMARY KEY);",
    );
    fs.writeFileSync(
      path.join(dir, "002_orphan.sql"),
      "CREATE TABLE child (parent_id INTEGER REFERENCES parent (id)); INSERT INTO child VALUES (42);",
    );

    expect(() => runMigrations(db, dir)).toThrow(/foreign key violation/);
    expect(
      db.prepare("SELECT name FROM schema_migrations").pluck().all(),
    ).toEqual(["001_parent.sql"]);
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'child'").get(),
    ).toBeUndefined();
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it('upgrades existing coupons to kind "milestone" without breaking orders that redeemed them', () => {
    const copy = (file: string) =>
      fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(dir, file));
    db.pragma("foreign_keys = ON");
    copy("001_initial_schema.sql");
    copy("002_seed_products.sql");
    runMigrations(db, dir);

    // A database as it looked before manual coupons: a coupon redeemed by an order.
    db.exec(`
      INSERT INTO carts (id, created_at, updated_at) VALUES ('c1', '${now}', '${now}');
      INSERT INTO coupons (code, milestone, discount_percent, created_at) VALUES ('SAVE10-OLD', 5, 10, '${now}');
      INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
        VALUES ('o1', 1, 'c1', 1000, 100, 900, 'SAVE10-OLD', 10, '${now}');
      UPDATE coupons SET redeemed_order_id = 'o1', redeemed_at = '${now}' WHERE code = 'SAVE10-OLD';
    `);

    copy("003_manual_coupons.sql");
    expect(runMigrations(db, dir)).toEqual(["003_manual_coupons.sql"]);

    expect(
      db
        .prepare("SELECT code, kind, milestone, redeemed_order_id FROM coupons")
        .all(),
    ).toEqual([
      {
        code: "SAVE10-OLD",
        kind: "milestone",
        milestone: 5,
        redeemed_order_id: "o1",
      },
    ]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    // orders.coupon_code still references the rebuilt table.
    expect(() =>
      db.exec(`INSERT INTO carts (id, created_at, updated_at) VALUES ('c2', '${now}', '${now}');
               INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, coupon_code, discount_percent, created_at)
                 VALUES ('o2', 2, 'c2', 1000, 100, 900, 'NO-SUCH-CODE', 10, '${now}')`),
    ).toThrow(/FOREIGN KEY/);
  });
});
