import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("carts", () => {
  let ctx: TestContext;
  let cartId: string;

  beforeEach(async () => {
    ctx = buildTestApp();
    cartId = (await request(ctx.app).post("/carts")).body.id;
  });
  afterEach(() => ctx.db.close());

  const addItem = (productId: string, quantity: unknown) =>
    request(ctx.app)
      .post(`/carts/${cartId}/items`)
      .send({ productId, quantity });

  it("creates an empty open cart", async () => {
    const res = await request(ctx.app).get(`/carts/${cartId}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: cartId,
      status: "open",
      orderId: null,
      items: [],
      itemCount: 0,
      subtotalCents: 0,
    });
  });

  it("adds, updates and removes items with correct totals", async () => {
    await addItem("classic-tee", 2);
    const added = await addItem("leather-wallet", 3);
    expect(added.status).toBe(201);
    expect(added.body.subtotalCents).toBe(2 * 1999 + 3 * 3333);
    expect(added.body.itemCount).toBe(5);

    const updated = await request(ctx.app)
      .patch(`/carts/${cartId}/items/classic-tee`)
      .send({ quantity: 1 });
    expect(updated.status).toBe(200);
    expect(
      updated.body.items.find(
        (i: { productId: string }) => i.productId === "classic-tee",
      ),
    ).toMatchObject({
      quantity: 1,
      unitPriceCents: 1999,
      lineTotalCents: 1999,
    });

    const removed = await request(ctx.app).delete(
      `/carts/${cartId}/items/leather-wallet`,
    );
    expect(removed.status).toBe(200);
    expect(removed.body.items).toHaveLength(1);
    expect(removed.body.subtotalCents).toBe(1999);
  });

  it("shows current prices, reflecting price changes made after the item was added", async () => {
    await addItem("wool-beanie", 2);
    await request(ctx.app)
      .patch("/admin/products/wool-beanie")
      .send({ priceCents: 1500 });
    const res = await request(ctx.app).get(`/carts/${cartId}`);
    expect(res.body.items[0]).toMatchObject({
      unitPriceCents: 1500,
      lineTotalCents: 3000,
    });
    expect(res.body.subtotalCents).toBe(3000);
  });

  it("flags lines whose stock dropped below the requested quantity", async () => {
    await addItem("limited-edition-print", 2);
    await request(ctx.app)
      .patch("/admin/products/limited-edition-print")
      .send({ inventory: 1 });
    const res = await request(ctx.app).get(`/carts/${cartId}`);
    expect(res.body.items[0]).toMatchObject({
      inStock: false,
      availableInventory: 1,
    });
  });

  it.each([0, -1, 1.5, "2", null, 1001])(
    "rejects invalid quantity %j",
    async (quantity) => {
      const res = await addItem("classic-tee", quantity);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: "VALIDATION_ERROR",
        details: { field: "quantity" },
      });
      expect(
        (await request(ctx.app).get(`/carts/${cartId}`)).body.items,
      ).toEqual([]);
    },
  );

  it("rejects unknown products and unknown body fields", async () => {
    const unknown = await addItem("does-not-exist", 1);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("PRODUCT_NOT_FOUND");

    const extra = await request(ctx.app)
      .post(`/carts/${cartId}/items`)
      .send({ productId: "classic-tee", quantity: 1, qty: 2 });
    expect(extra.status).toBe(400);
    expect(extra.body.error.details.unknownFields).toEqual(["qty"]);
  });

  it("rejects quantities above available stock", async () => {
    const res = await addItem("limited-edition-print", 4);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: "INSUFFICIENT_INVENTORY",
      details: {
        items: [
          { productId: "limited-edition-print", requested: 4, available: 3 },
        ],
      },
    });
  });

  it("does not double the quantity when an add is retried", async () => {
    const first = await addItem("classic-tee", 2);
    const retry = await addItem("classic-tee", 2);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(409);
    expect(retry.body.error).toMatchObject({
      code: "ITEM_ALREADY_IN_CART",
      details: { quantity: 2 },
    });
    expect(
      (await request(ctx.app).get(`/carts/${cartId}`)).body.items[0].quantity,
    ).toBe(2);
  });

  it("returns distinguishable not-found errors", async () => {
    expect((await request(ctx.app).get("/carts/missing")).body.error.code).toBe(
      "CART_NOT_FOUND",
    );
    const res = await request(ctx.app)
      .patch(`/carts/${cartId}/items/classic-tee`)
      .send({ quantity: 1 });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("CART_ITEM_NOT_FOUND");
    expect(
      (await request(ctx.app).delete(`/carts/${cartId}/items/classic-tee`)).body
        .error.code,
    ).toBe("CART_ITEM_NOT_FOUND");
  });
});
