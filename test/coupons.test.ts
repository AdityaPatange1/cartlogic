import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("coupons", () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = buildTestApp({ nthOrder: 3, discountPercent: 10 });
  });
  afterEach(() => ctx.db.close());

  async function cartWith(items: Record<string, number>): Promise<string> {
    const cartId = (await request(ctx.app).post("/carts")).body.id as string;
    for (const [productId, quantity] of Object.entries(items)) {
      await request(ctx.app)
        .post(`/carts/${cartId}/items`)
        .send({ productId, quantity });
    }
    return cartId;
  }

  async function placeOrders(count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      const res = await request(ctx.app).post(
        `/carts/${await cartWith({ "classic-tee": 1 })}/checkout`,
      );
      expect(res.status).toBe(201);
    }
  }

  const generate = () => request(ctx.app).post("/admin/coupons");
  const couponCount = () =>
    ctx.db.prepare("SELECT COUNT(*) FROM coupons").pluck().get();

  describe("generation", () => {
    it("refuses before the first milestone is reached", async () => {
      await placeOrders(2);
      const res = await generate();
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: "MILESTONE_NOT_REACHED",
        details: { ordersPlaced: 2, nthOrder: 3, ordersUntilNextMilestone: 1 },
      });
      expect(couponCount()).toBe(0);
    });

    it("generates exactly one coupon per milestone", async () => {
      await placeOrders(3);
      const first = await generate();
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        milestone: 3,
        discountPercent: 10,
        status: "available",
        redeemedOrderId: null,
      });
      expect(first.body.code).toMatch(/^SAVE10-[A-Z2-9]{8}$/);

      const again = await generate();
      expect(again.status).toBe(409);
      expect(again.body.error).toMatchObject({
        code: "MILESTONE_ALREADY_REWARDED",
        details: { milestone: 3, couponCode: first.body.code },
      });
      expect(couponCount()).toBe(1);
    });

    it("only rewards the latest milestone; older unrewarded milestones are forfeited", async () => {
      await placeOrders(7); // milestones 3 and 6 reached, none rewarded
      const res = await generate();
      expect(res.body.milestone).toBe(6);
      expect((await generate()).body.error.code).toBe(
        "MILESTONE_ALREADY_REWARDED",
      );
      expect(couponCount()).toBe(1);

      await placeOrders(2); // 9 orders -> milestone 9
      expect((await generate()).body.milestone).toBe(9);
    });

    it("snapshots the discount percentage at generation time", async () => {
      await placeOrders(3);
      const code = (await generate()).body.code;
      ctx.config.coupon.discountPercent = 50; // later config change
      const cartId = await cartWith({ "denim-jacket": 1 });
      const order = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: code });
      expect(order.body.discount).toEqual({
        couponCode: code,
        percent: 10,
        amountCents: 795,
      });
    });
  });

  describe("redemption at checkout", () => {
    let code: string;
    beforeEach(async () => {
      await placeOrders(3);
      code = (await generate()).body.code;
    });

    it("applies the discount, rounding half-up, and records the coupon on the order", async () => {
      const cartId = await cartWith({ "denim-jacket": 1, "wool-beanie": 1 }); // 7950 + 1250 = 9200
      const res = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: code.toLowerCase() });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        subtotalCents: 9200,
        discountCents: 920,
        totalCents: 8280,
        discount: { couponCode: code, percent: 10, amountCents: 920 },
      });

      const coupons = await request(ctx.app).get("/admin/coupons");
      expect(coupons.body.coupons[0]).toMatchObject({
        code,
        status: "redeemed",
        redeemedOrderId: res.body.id,
      });
    });

    it("can be redeemed only once", async () => {
      await request(ctx.app)
        .post(`/carts/${await cartWith({ "classic-tee": 1 })}/checkout`)
        .send({ couponCode: code });
      const second = await request(ctx.app)
        .post(`/carts/${await cartWith({ "classic-tee": 1 })}/checkout`)
        .send({ couponCode: code });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe("COUPON_ALREADY_REDEEMED");
    });

    it("is not consumed by a checkout that fails", async () => {
      const cartId = await cartWith({ "limited-edition-print": 2 });
      await request(ctx.app)
        .patch("/admin/products/limited-edition-print")
        .send({ inventory: 1 });

      const failed = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: code });
      expect(failed.body.error.code).toBe("INSUFFICIENT_INVENTORY");
      expect(
        (await request(ctx.app).get("/admin/coupons")).body.coupons[0].status,
      ).toBe("available");

      const ok = await request(ctx.app)
        .post(`/carts/${await cartWith({ "classic-tee": 1 })}/checkout`)
        .send({ couponCode: code });
      expect(ok.status).toBe(201);
      expect(ok.body.discount.couponCode).toBe(code);
    });

    it("rejects unknown coupons without placing the order", async () => {
      const cartId = await cartWith({ "classic-tee": 1 });
      const res = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: "NOPE" });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: "COUPON_NOT_FOUND",
        details: { couponCode: "NOPE" },
      });
      expect((await request(ctx.app).get(`/carts/${cartId}`)).body.status).toBe(
        "open",
      );
    });

    it("replays a retried coupon checkout, but rejects a retry that asks for a different coupon", async () => {
      const cartId = await cartWith({ "classic-tee": 1 });
      const first = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: code });
      const retry = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: code });
      expect(retry.status).toBe(200);
      expect(retry.body).toEqual(first.body);

      const withoutCoupon = await request(ctx.app).post(
        `/carts/${cartId}/checkout`,
      );
      expect(withoutCoupon.status).toBe(409);
      expect(withoutCoupon.body.error).toMatchObject({
        code: "CART_ALREADY_CHECKED_OUT",
        details: { orderId: first.body.id, couponCode: code },
      });
    });

    it("rejects a misspelt couponCode field instead of silently ignoring it", async () => {
      const cartId = await cartWith({ "classic-tee": 1 });
      const res = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ coupon: code });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("never produces a negative total, even at 100% off", async () => {
      ctx.config.coupon.discountPercent = 100;
      await placeOrders(3); // 6 orders placed -> milestone 6
      const generated = await generate();
      expect(generated.body).toMatchObject({
        milestone: 6,
        discountPercent: 100,
      });
      const full = generated.body.code;
      const res = await request(ctx.app)
        .post(`/carts/${await cartWith({ "leather-wallet": 1 })}/checkout`)
        .send({ couponCode: full });
      expect(res.body).toMatchObject({
        subtotalCents: 3333,
        discountCents: 3333,
        totalCents: 0,
      });
    });
  });

  describe("manual coupons", () => {
    const issue = (body: object) =>
      request(ctx.app).post("/admin/coupons/manual").send(body);

    it("issues a coupon with the chosen percent and a random code, before any orders", async () => {
      const res = await issue({ discountPercent: 25 });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        kind: "manual",
        milestone: null,
        discountPercent: 25,
        status: "available",
      });
      expect(res.body.code).toMatch(/^SAVE25-[A-Z2-9]{8}$/);
    });

    it("accepts a custom code, stored upper-case and matched case-insensitively at checkout", async () => {
      const res = await issue({ discountPercent: 20, code: " welcome20 " });
      expect(res.body.code).toBe("WELCOME20");

      const cartId = await cartWith({ "denim-jacket": 1 }); // 7950
      const order = await request(ctx.app)
        .post(`/carts/${cartId}/checkout`)
        .send({ couponCode: "Welcome20" });
      expect(order.status).toBe(201);
      expect(order.body.discount).toEqual({
        couponCode: "WELCOME20",
        percent: 20,
        amountCents: 1590,
      });

      const reuse = await request(ctx.app)
        .post(`/carts/${await cartWith({ "classic-tee": 1 })}/checkout`)
        .send({ couponCode: "WELCOME20" });
      expect(reuse.body.error.code).toBe("COUPON_ALREADY_REDEEMED");
    });

    it("rejects a custom code that is already taken, in any case", async () => {
      await issue({ discountPercent: 20, code: "WELCOME20" });
      const again = await issue({ discountPercent: 50, code: "welcome20" });
      expect(again.status).toBe(409);
      expect(again.body.error).toMatchObject({
        code: "COUPON_CODE_TAKEN",
        details: { code: "WELCOME20" },
      });

      await placeOrders(3);
      const milestoneCode = (await generate()).body.code as string;
      expect(
        (await issue({ discountPercent: 5, code: milestoneCode })).body.error
          .code,
      ).toBe("COUPON_CODE_TAKEN");
    });

    it.each([
      [{}, "discountPercent"],
      [{ discountPercent: 0 }, "discountPercent"],
      [{ discountPercent: 101 }, "discountPercent"],
      [{ discountPercent: 12.5 }, "discountPercent"],
      [{ discountPercent: "10" }, "discountPercent"],
      [{ discountPercent: 10, code: "AB" }, "code"],
      [{ discountPercent: 10, code: "-WELCOME" }, "code"],
      [{ discountPercent: 10, code: "HELLO WORLD" }, "code"],
      [{ discountPercent: 10, code: "X".repeat(33) }, "code"],
      [{ discountPercent: 10, milestone: 5 }, "milestone"],
    ])("rejects invalid body %j", async (body, field) => {
      const res = await issue(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: "VALIDATION_ERROR",
        details: { field },
      });
      expect(couponCount()).toBe(0);
    });

    it("never counts toward or against milestone rewards", async () => {
      await issue({ discountPercent: 15 });
      expect((await generate()).body.error.code).toBe("MILESTONE_NOT_REACHED");

      await placeOrders(3);
      await issue({ discountPercent: 15 });
      const milestone = await generate();
      expect(milestone.status).toBe(201);
      expect(milestone.body).toMatchObject({ kind: "milestone", milestone: 3 });

      const report = (await request(ctx.app).get("/admin/report")).body;
      expect(report.rewards).toMatchObject({
        latestMilestone: 3,
        latestMilestoneRewarded: true,
      });
    });
  });
});
