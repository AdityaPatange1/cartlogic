import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type DB } from "../src/db/index.ts";

/**
 * The schema is the last line of defence for the core invariants: even if service code had a bug,
 * these writes must be rejected by SQLite itself.
 */
describe("schema constraints", () => {
  let db: DB;
  const now = "2026-01-01T00:00:00.000Z";

  const insertOrder = (
    id: string,
    orderNumber: number,
    cartId: string,
    extra = "",
  ) =>
    db.exec(
      `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, created_at ${extra ? ", coupon_code, discount_percent" : ""})
       VALUES ('${id}', ${orderNumber}, '${cartId}', 1000, ${extra ? 100 : 0}, ${extra ? 900 : 1000}, '${now}' ${extra})`,
    );

  beforeEach(() => {
    db = openDatabase(":memory:");
    db.exec(
      `INSERT INTO carts (id, created_at, updated_at) VALUES ('c1', '${now}', '${now}'), ('c2', '${now}', '${now}')`,
    );
  });

  afterEach(() => db.close());

  it("seeds at least five products including one with limited inventory", () => {
    const products = db.prepare("SELECT id, inventory FROM products").all() as {
      id: string;
      inventory: number;
    }[];
    expect(products.length).toBeGreaterThanOrEqual(5);
    expect(products.some((p) => p.inventory <= 5)).toBe(true);
  });

  it("rejects negative inventory (no overselling)", () => {
    expect(() =>
      db.exec(
        `UPDATE products SET inventory = -1 WHERE id = 'limited-edition-print'`,
      ),
    ).toThrow(/CHECK/);
  });

  it("rejects a second order for the same cart", () => {
    insertOrder("o1", 1, "c1");
    expect(() => insertOrder("o2", 2, "c1")).toThrow(/UNIQUE/);
  });

  it("rejects a coupon being used by two orders", () => {
    db.exec(
      `INSERT INTO coupons (code, kind, milestone, discount_percent, created_at) VALUES ('C1', 'milestone', 5, 10, '${now}')`,
    );
    insertOrder("o1", 1, "c1", ", 'C1', 10");
    expect(() => insertOrder("o2", 2, "c2", ", 'C1', 10")).toThrow(/UNIQUE/);
  });

  it("rejects two coupons for the same milestone", () => {
    db.exec(
      `INSERT INTO coupons (code, kind, milestone, discount_percent, created_at) VALUES ('C1', 'milestone', 5, 10, '${now}')`,
    );
    expect(() =>
      db.exec(
        `INSERT INTO coupons (code, kind, milestone, discount_percent, created_at) VALUES ('C2', 'milestone', 5, 10, '${now}')`,
      ),
    ).toThrow(/UNIQUE/);
  });

  it("rejects inconsistent or negative order totals", () => {
    expect(() =>
      db.exec(
        `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, created_at)
         VALUES ('o1', 1, 'c1', 1000, 0, 999, '${now}')`,
      ),
    ).toThrow(/CHECK/);
    db.exec(
      `INSERT INTO coupons (code, kind, milestone, discount_percent, created_at) VALUES ('C1', 'milestone', 5, 10, '${now}')`,
    );
    expect(() =>
      db.exec(
        `INSERT INTO orders (id, order_number, cart_id, subtotal_cents, discount_cents, total_cents, created_at, coupon_code, discount_percent)
         VALUES ('o1', 1, 'c1', 1000, 1500, -500, '${now}', 'C1', 10)`,
      ),
    ).toThrow(/CHECK/);
  });

  it("requires a milestone on milestone coupons and forbids one on manual coupons", () => {
    const insert = (code: string, kind: string, milestone: number | null) =>
      db
        .prepare(
          "INSERT INTO coupons (code, kind, milestone, discount_percent, created_at) VALUES (?, ?, ?, 10, ?)",
        )
        .run(code, kind, milestone, now);

    expect(() => insert("A", "milestone", null)).toThrow(/CHECK/);
    expect(() => insert("B", "manual", 5)).toThrow(/CHECK/);
    expect(() => insert("C", "gift", null)).toThrow(/CHECK/);
    insert("M1", "manual", null);
    insert("M2", "manual", null); // many manual coupons may share a NULL milestone
    expect(
      db
        .prepare("SELECT COUNT(*) FROM coupons WHERE kind = 'manual'")
        .pluck()
        .get(),
    ).toBe(2);
  });
});
