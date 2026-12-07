import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type DB } from "../src/db/index.ts";
import type { Order } from "../src/models/index.ts";
import { createDataStore, type DataStore } from "../src/db/store.ts";

/**
 * The data-access layer in isolation: mapping between rows and models, and the conditional writes
 * the services rely on for race-free stock and coupon handling.
 */
describe("data store repositories", () => {
  let db: DB;
  let store: DataStore;
  const now = "2026-01-01T00:00:00.000Z";

  beforeEach(() => {
    db = openDatabase(":memory:");
    store = createDataStore(db);
  });
  afterEach(() => db.close());

  const order = (overrides: Partial<Order> = {}): Order => ({
    id: "o1",
    orderNumber: 1,
    cartId: "c1",
    subtotalCents: 3998,
    discountCents: 0,
    totalCents: 3998,
    couponCode: null,
    discountPercent: null,
    createdAt: now,
    items: [
      {
        productId: "classic-tee",
        productName: "Classic Cotton T-Shirt",
        unitPriceCents: 1999,
        quantity: 2,
        lineTotalCents: 3998,
      },
    ],
    ...overrides,
  });

  it("maps rows to camelCase models", () => {
    expect(store.products.findById("limited-edition-print")).toEqual({
      id: "limited-edition-print",
      name: "Limited Edition Art Print",
      priceCents: 12000,
      inventory: 3,
    });
    expect(store.products.findById("nope")).toBeUndefined();
  });

  it("decrements inventory only when enough stock remains", () => {
    expect(
      store.products.decrementInventory("limited-edition-print", 2, now),
    ).toBe(true);
    expect(
      store.products.decrementInventory("limited-edition-print", 2, now),
    ).toBe(false);
    expect(store.products.findById("limited-edition-print")?.inventory).toBe(1);
  });

  it("round-trips an order with its line snapshot", () => {
    store.carts.insert({
      id: "c1",
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
    store.orders.insert(order());
    expect(store.orders.findById("o1")).toEqual(order());
    expect(store.orders.findByCartId("c1")?.id).toBe("o1");
    expect(store.orders.count()).toBe(1);
    expect(store.orders.nextOrderNumber()).toBe(2);
  });

  it("claims a coupon at most once", () => {
    store.carts.insert({
      id: "c1",
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
    store.coupons.insert({
      code: "C1",
      kind: "milestone",
      milestone: 5,
      discountPercent: 10,
      createdAt: now,
    });
    store.orders.insert(
      order({
        couponCode: "C1",
        discountPercent: 10,
        discountCents: 400,
        totalCents: 3598,
      }),
    );

    expect(store.coupons.claim("C1", "o1", now)).toBe(true);
    expect(store.coupons.claim("C1", "o1", now)).toBe(false);
    expect(store.coupons.findByCode("C1")).toMatchObject({
      redeemedOrderId: "o1",
      redeemedAt: now,
    });
    expect(store.coupons.firstCodeAtOrAfterMilestone(5)).toBe("C1");
    expect(store.coupons.firstCodeAtOrAfterMilestone(6)).toBeUndefined();
  });

  it("manages cart lines and closes a cart only once", () => {
    store.carts.insert({
      id: "c1",
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
    store.carts.insertItem("c1", "wool-beanie", 2, now);
    expect(store.carts.lines("c1")).toEqual([
      {
        productId: "wool-beanie",
        name: "Wool Beanie",
        priceCents: 1250,
        inventory: 60,
        quantity: 2,
      },
    ]);
    expect(store.carts.setItemQuantity("c1", "wool-beanie", 3)).toBe(true);
    expect(store.carts.setItemQuantity("c1", "classic-tee", 3)).toBe(false);
    expect(store.carts.itemQuantity("c1", "wool-beanie")).toBe(3);
    expect(store.carts.markCheckedOut("c1", now)).toBe(true);
    expect(store.carts.markCheckedOut("c1", now)).toBe(false);
  });

  it("rolls back every repository write when a unit of work throws", () => {
    expect(() =>
      store.write(() => {
        store.products.decrementInventory("classic-tee", 5, now);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.products.findById("classic-tee")?.inventory).toBe(100);
  });
});
