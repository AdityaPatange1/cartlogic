import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { openDatabase, type DB } from "../src/db/index.ts";
import { createDataStore, type DataStore } from "../src/db/store.ts";
import { addItem, createCart } from "../src/services/carts.ts";
import { checkout } from "../src/services/checkout.ts";
import { generateCoupon } from "../src/services/coupons.ts";
import { buildTestApp, type TestContext } from "./helpers.ts";
import { runInParallel } from "./support/parallel.ts";

const LIMITED = "limited-edition-print"; // seeded with inventory 3

function inventoryOf(db: DB, productId: string): number {
  return db
    .prepare("SELECT inventory FROM products WHERE id = ?")
    .pluck()
    .get(productId) as number;
}
const count = (db: DB, table: string) =>
  db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
const codes = (
  responses: { status: number; body: { error?: { code: string } } }[],
) => responses.map((r) => r.body.error?.code ?? r.status).sort();

/**
 * Overlapping HTTP requests against one app instance. The requests are genuinely in flight at the
 * same time: one server, Promise.all, no awaiting in between.
 */
describe("concurrent and repeated HTTP requests", () => {
  let ctx: TestContext;
  let server: http.Server;

  beforeEach(() => {
    ctx = buildTestApp({ nthOrder: 2, discountPercent: 10 });
    server = http.createServer(ctx.app);
  });
  afterEach(() => {
    server.close();
    ctx.db.close();
  });

  async function cartWith(items: Record<string, number>): Promise<string> {
    const cartId = (await request(server).post("/carts")).body.id as string;
    for (const [productId, quantity] of Object.entries(items)) {
      expect(
        (
          await request(server)
            .post(`/carts/${cartId}/items`)
            .send({ productId, quantity })
        ).status,
      ).toBe(201);
    }
    return cartId;
  }

  it("does not oversell when many customers check out the last units at once", async () => {
    const carts = await Promise.all(
      Array.from({ length: 10 }, () => cartWith({ [LIMITED]: 1 })),
    );
    const responses = await Promise.all(
      carts.map((id) => request(server).post(`/carts/${id}/checkout`)),
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(3);
    expect(codes(responses.filter((r) => r.status !== 201))).toEqual(
      Array(7).fill("INSUFFICIENT_INVENTORY"),
    );
    expect(inventoryOf(ctx.db, LIMITED)).toBe(0);
    expect(count(ctx.db, "orders")).toBe(3);
  });

  it("creates exactly one order when the same checkout is fired repeatedly in parallel", async () => {
    const cartId = await cartWith({ [LIMITED]: 2 });
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(server).post(`/carts/${cartId}/checkout`),
      ),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([
      200, 200, 200, 200, 200, 200, 200, 201,
    ]);
    expect(new Set(responses.map((r) => r.body.id)).size).toBe(1);
    expect(inventoryOf(ctx.db, LIMITED)).toBe(1); // decremented once, not eight times
    expect(count(ctx.db, "orders")).toBe(1);
  });

  it("lets only one of several concurrent checkouts redeem the same coupon", async () => {
    for (let i = 0; i < 2; i++)
      await request(server).post(
        `/carts/${await cartWith({ "classic-tee": 1 })}/checkout`,
      );
    const code = (await request(server).post("/admin/coupons")).body
      .code as string;

    const carts = await Promise.all(
      Array.from({ length: 6 }, () => cartWith({ "denim-jacket": 1 })),
    );
    const responses = await Promise.all(
      carts.map((id) =>
        request(server)
          .post(`/carts/${id}/checkout`)
          .send({ couponCode: code }),
      ),
    );

    const winners = responses.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.body.discount).toEqual({
      couponCode: code,
      percent: 10,
      amountCents: 795,
    });
    expect(codes(responses.filter((r) => r.status !== 201))).toEqual(
      Array(5).fill("COUPON_ALREADY_REDEEMED"),
    );
    // Losers placed nothing and kept their carts open; only one jacket left the shelf.
    expect(inventoryOf(ctx.db, "denim-jacket")).toBe(24);
    const statuses = await Promise.all(
      carts.map(
        async (id) => (await request(server).get(`/carts/${id}`)).body.status,
      ),
    );
    expect(statuses.filter((s) => s === "open")).toHaveLength(5);
  });

  it("generates a single coupon when admins request generation concurrently", async () => {
    for (let i = 0; i < 2; i++)
      await request(server).post(
        `/carts/${await cartWith({ "classic-tee": 1 })}/checkout`,
      );
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => request(server).post("/admin/coupons")),
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(codes(responses.filter((r) => r.status !== 201))).toEqual(
      Array(5).fill("MILESTONE_ALREADY_REWARDED"),
    );
    expect(count(ctx.db, "coupons")).toBe(1);
  });

  it("creates a custom-code manual coupon once when the same request races", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(server)
          .post("/admin/coupons/manual")
          .send({ discountPercent: 20, code: "FLASH" }),
      ),
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(codes(responses.filter((r) => r.status !== 201))).toEqual(
      Array(5).fill("COUPON_CODE_TAKEN"),
    );
    expect(count(ctx.db, "coupons")).toBe(1);
  });
});

/**
 * Several worker threads, each with its own SQLite connection to one database file, behave like
 * separate application instances. Unlike the HTTP tests above, nothing serialises them in
 * JavaScript; only SQLite's locking (BEGIN IMMEDIATE + busy_timeout) and the schema constraints
 * stand between them and a race.
 */
describe("concurrent checkouts across separate database connections", () => {
  let dir: string;
  let dbPath: string;
  let db: DB;
  let store: DataStore;
  const coupon = { nthOrder: 2, discountPercent: 10 };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cartlogic-concurrency-"));
    dbPath = path.join(dir, "shop.db");
    db = openDatabase(dbPath);
    store = createDataStore(db);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("does not oversell limited inventory", async () => {
    const carts = Array.from({ length: 8 }, () => {
      const cart = createCart(store);
      addItem(store, cart.id, LIMITED, 1);
      return cart.id;
    });

    const results = await runInParallel(
      dbPath,
      carts.map((cartId) => ({ action: "checkout" as const, cartId })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(
      results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.code)),
    ).toEqual(Array(5).fill("INSUFFICIENT_INVENTORY"));
    expect(inventoryOf(db, LIMITED)).toBe(0);
    expect(
      db
        .prepare(
          "SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE product_id = ?",
        )
        .pluck()
        .get(LIMITED),
    ).toBe(3);
  });

  it("redeems a coupon at most once and never loses it", async () => {
    for (let i = 0; i < 2; i++) {
      const cart = createCart(store);
      addItem(store, cart.id, "classic-tee", 1);
      checkout(store, cart.id);
    }
    const code = generateCoupon(store, coupon).code;
    const carts = Array.from({ length: 6 }, () => {
      const cart = createCart(store);
      addItem(store, cart.id, "wool-beanie", 1);
      return cart.id;
    });

    const results = await runInParallel(
      dbPath,
      carts.map((cartId) => ({
        action: "checkout" as const,
        cartId,
        couponCode: code,
      })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(
      results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.code)),
    ).toEqual(Array(5).fill("COUPON_ALREADY_REDEEMED"));
    expect(
      db
        .prepare("SELECT COUNT(*) FROM orders WHERE coupon_code = ?")
        .pluck()
        .get(code),
    ).toBe(1);
    const redeemedBy = db
      .prepare("SELECT redeemed_order_id FROM coupons WHERE code = ?")
      .pluck()
      .get(code);
    expect(redeemedBy).toBe(
      (results.find((r) => r.ok) as { value: { orderId: string } }).value
        .orderId,
    );
  });

  it("replays the same cart checkout from several instances without duplicating it", async () => {
    const cart = createCart(store);
    addItem(store, cart.id, "denim-jacket", 2);

    const results = await runInParallel(
      dbPath,
      Array.from({ length: 6 }, () => ({
        action: "checkout" as const,
        cartId: cart.id,
      })),
    );

    const values = results.map((r) =>
      r.ok ? (r.value as { orderId: string; replayed: boolean }) : null,
    );
    expect(values.every((v) => v !== null)).toBe(true);
    expect(new Set(values.map((v) => v?.orderId)).size).toBe(1);
    expect(values.filter((v) => v?.replayed === false)).toHaveLength(1);
    expect(inventoryOf(db, "denim-jacket")).toBe(23);
  });

  it("generates one coupon per milestone across instances", async () => {
    for (let i = 0; i < 2; i++) {
      const cart = createCart(store);
      addItem(store, cart.id, "classic-tee", 1);
      checkout(store, cart.id);
    }
    const results = await runInParallel(
      dbPath,
      Array.from({ length: 6 }, () => ({
        action: "generateCoupon" as const,
        ...coupon,
      })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(count(db, "coupons")).toBe(1);
  });

  it("issues a custom code at most once across instances", async () => {
    const results = await runInParallel(
      dbPath,
      Array.from({ length: 6 }, () => ({
        action: "manualCoupon" as const,
        discountPercent: 20,
        code: "FLASH",
      })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(
      results.filter((r) => !r.ok).map((r) => (r.ok ? null : r.code)),
    ).toEqual(Array(5).fill("COUPON_CODE_TAKEN"));
    expect(count(db, "coupons")).toBe(1);
  });

  it("applies migrations exactly once when instances start against a new database together", async () => {
    const freshPath = path.join(dir, "fresh.db");
    const results = await runInParallel(
      freshPath,
      Array.from({ length: 6 }, () => ({ action: "open" as const })),
    );

    expect(results.every((r) => r.ok)).toBe(true);
    const fresh = new Database(freshPath, { readonly: true });
    expect(fresh.prepare("SELECT COUNT(*) FROM products").pluck().get()).toBe(
      6,
    );
    const migrationFiles = fs
      .readdirSync(path.resolve(import.meta.dirname, "../migrations"))
      .filter((f) => f.endsWith(".sql"));
    expect(
      fresh.prepare("SELECT COUNT(*) FROM schema_migrations").pluck().get(),
    ).toBe(migrationFiles.length);
    fresh.close();
  });
});

describe("lock contention", () => {
  it("reports SERVICE_BUSY (503, retryable) when the write lock cannot be acquired in time", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cartlogic-busy-"));
    const dbPath = path.join(dir, "shop.db");
    const db = openDatabase(dbPath);
    const config: Config = {
      port: 0,
      databasePath: dbPath,
      coupon: { nthOrder: 5, discountPercent: 10 },
    };
    const app = createApp({ db, config, validateResponses: true });
    const cartId = (await request(app).post("/carts")).body.id as string;
    await request(app)
      .post(`/carts/${cartId}/items`)
      .send({ productId: "classic-tee", quantity: 1 });

    const other = new Database(dbPath);
    other.exec("BEGIN IMMEDIATE"); // another instance holds the write lock
    db.pragma("busy_timeout = 50");
    try {
      const res = await request(app).post(`/carts/${cartId}/checkout`);
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("1");
      expect(res.body.error).toMatchObject({
        code: "SERVICE_BUSY",
        details: { retryable: true },
      });
    } finally {
      other.exec("ROLLBACK");
      other.close();
    }

    // Once the lock is released, the retry succeeds.
    expect((await request(app).post(`/carts/${cartId}/checkout`)).status).toBe(
      201,
    );
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
