import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("checkout", () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = buildTestApp();
  });
  afterEach(() => ctx.db.close());

  const inventoryOf = (productId: string) =>
    (
      ctx.db
        .prepare("SELECT inventory FROM products WHERE id = ?")
        .get(productId) as { inventory: number }
    ).inventory;

  async function cartWith(items: Record<string, number>): Promise<string> {
    const cartId = (await request(ctx.app).post("/carts")).body.id as string;
    for (const [productId, quantity] of Object.entries(items)) {
      const res = await request(ctx.app)
        .post(`/carts/${cartId}/items`)
        .send({ productId, quantity });
      expect(res.status).toBe(201);
    }
    return cartId;
  }

  it("creates an order, decrements inventory and closes the cart", async () => {
    const cartId = await cartWith({ "classic-tee": 2, "leather-wallet": 1 });
    const res = await request(ctx.app).post(`/carts/${cartId}/checkout`);

    expect(res.status).toBe(201);
    expect(res.headers["location"]).toBe(`/orders/${res.body.id}`);
    expect(res.headers["idempotent-replayed"]).toBe("false");
    expect(res.body).toMatchObject({
      orderNumber: 1,
      cartId,
      status: "placed",
      subtotalCents: 2 * 1999 + 3333,
      discountCents: 0,
      totalCents: 2 * 1999 + 3333,
      discount: null,
    });
    expect(inventoryOf("classic-tee")).toBe(98);
    expect(inventoryOf("leather-wallet")).toBe(29);

    const cart = await request(ctx.app).get(`/carts/${cartId}`);
    expect(cart.body).toMatchObject({
      status: "checked_out",
      orderId: res.body.id,
    });

    const mutate = await request(ctx.app)
      .post(`/carts/${cartId}/items`)
      .send({ productId: "wool-beanie", quantity: 1 });
    expect(mutate.status).toBe(409);
    expect(mutate.body.error.code).toBe("CART_ALREADY_CHECKED_OUT");
  });

  it("is idempotent: a retried checkout returns the same order and changes nothing", async () => {
    const cartId = await cartWith({ "denim-jacket": 2 });
    const first = await request(ctx.app).post(`/carts/${cartId}/checkout`);
    const retry = await request(ctx.app).post(`/carts/${cartId}/checkout`);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.headers["idempotent-replayed"]).toBe("true");
    expect(retry.body).toEqual(first.body);
    expect(inventoryOf("denim-jacket")).toBe(23);
    expect(ctx.db.prepare("SELECT COUNT(*) FROM orders").pluck().get()).toBe(1);
  });

  it("charges the current price when the price changed after the item was added", async () => {
    const cartId = await cartWith({ "wool-beanie": 2 });
    await request(ctx.app)
      .patch("/admin/products/wool-beanie")
      .send({ priceCents: 1500 });
    const res = await request(ctx.app).post(`/carts/${cartId}/checkout`);
    expect(res.body.items[0]).toMatchObject({
      unitPriceCents: 1500,
      lineTotalCents: 3000,
    });
    expect(res.body.totalCents).toBe(3000);
  });

  it("keeps the order snapshot intact when product data changes later", async () => {
    const cartId = await cartWith({ "canvas-sneakers": 1 });
    const placed = await request(ctx.app).post(`/carts/${cartId}/checkout`);
    ctx.db
      .prepare(
        `UPDATE products SET name = 'Renamed', price_cents = 1 WHERE id = 'canvas-sneakers'`,
      )
      .run();

    const order = await request(ctx.app).get(`/orders/${placed.body.id}`);
    expect(order.status).toBe(200);
    expect(order.body.items).toEqual([
      {
        productId: "canvas-sneakers",
        productName: "Canvas Sneakers",
        unitPriceCents: 5499,
        quantity: 1,
        lineTotalCents: 5499,
      },
    ]);
    expect(order.body.totalCents).toBe(5499);
  });

  it("rejects an empty cart", async () => {
    const cartId = await cartWith({});
    const res = await request(ctx.app).post(`/carts/${cartId}/checkout`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("CART_EMPTY");
  });

  it("rejects the whole checkout when stock no longer covers the cart, with no partial effects", async () => {
    const cartId = await cartWith({
      "classic-tee": 1,
      "limited-edition-print": 3,
    });
    await request(ctx.app)
      .patch("/admin/products/limited-edition-print")
      .send({ inventory: 2 });

    const res = await request(ctx.app).post(`/carts/${cartId}/checkout`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: "INSUFFICIENT_INVENTORY",
      details: {
        items: [
          { productId: "limited-edition-print", requested: 3, available: 2 },
        ],
      },
    });
    expect(inventoryOf("classic-tee")).toBe(100);
    expect(inventoryOf("limited-edition-print")).toBe(2);
    expect((await request(ctx.app).get(`/carts/${cartId}`)).body.status).toBe(
      "open",
    );

    // The customer can fix the cart and retry.
    await request(ctx.app)
      .patch(`/carts/${cartId}/items/limited-edition-print`)
      .send({ quantity: 2 });
    expect(
      (await request(ctx.app).post(`/carts/${cartId}/checkout`)).status,
    ).toBe(201);
    expect(inventoryOf("limited-edition-print")).toBe(0);
  });

  it("returns ORDER_NOT_FOUND / CART_NOT_FOUND for unknown ids", async () => {
    expect((await request(ctx.app).get("/orders/nope")).body.error.code).toBe(
      "ORDER_NOT_FOUND",
    );
    expect(
      (await request(ctx.app).post("/carts/nope/checkout")).body.error.code,
    ).toBe("CART_NOT_FOUND");
  });

  it("numbers orders sequentially", async () => {
    const a = await request(ctx.app).post(
      `/carts/${await cartWith({ "classic-tee": 1 })}/checkout`,
    );
    const b = await request(ctx.app).post(
      `/carts/${await cartWith({ "classic-tee": 1 })}/checkout`,
    );
    expect([a.body.orderNumber, b.body.orderNumber]).toEqual([1, 2]);
    const list = await request(ctx.app).get("/admin/orders");
    expect(list.body.orders.map((o: { id: string }) => o.id)).toEqual([
      a.body.id,
      b.body.id,
    ]);
  });
});
