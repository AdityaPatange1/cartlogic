import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("products", () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = buildTestApp();
  });
  afterEach(() => ctx.db.close());

  it("lists the seeded catalogue with integer-cent prices", async () => {
    const res = await request(ctx.app).get("/products");
    expect(res.status).toBe(200);
    expect(res.body.products.length).toBeGreaterThanOrEqual(5);
    expect(res.body.products).toContainEqual({
      id: "limited-edition-print",
      name: "Limited Edition Art Print",
      priceCents: 12000,
      inventory: 3,
    });
  });

  it("returns PRODUCT_NOT_FOUND for unknown products", async () => {
    const res = await request(ctx.app).get("/products/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("lets an admin change price and inventory", async () => {
    const res = await request(ctx.app)
      .patch("/admin/products/wool-beanie")
      .send({ priceCents: 999, inventory: 7 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: "wool-beanie",
      priceCents: 999,
      inventory: 7,
    });
  });

  it.each([
    [{}, "VALIDATION_ERROR"],
    [{ priceCents: -1 }, "VALIDATION_ERROR"],
    [{ priceCents: 9.99 }, "VALIDATION_ERROR"],
    [{ inventory: "5" }, "VALIDATION_ERROR"],
    [{ price: 100 }, "VALIDATION_ERROR"],
  ])("rejects invalid admin product update %j", async (body, code) => {
    const res = await request(ctx.app)
      .patch("/admin/products/wool-beanie")
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });
});
