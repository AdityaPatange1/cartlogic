import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("admin report", () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = buildTestApp({ nthOrder: 2, discountPercent: 25 });
  });
  afterEach(() => ctx.db.close());

  async function checkout(items: Record<string, number>, couponCode?: string) {
    const cartId = (await request(ctx.app).post("/carts")).body.id as string;
    for (const [productId, quantity] of Object.entries(items)) {
      await request(ctx.app)
        .post(`/carts/${cartId}/items`)
        .send({ productId, quantity });
    }
    return request(ctx.app)
      .post(`/carts/${cartId}/checkout`)
      .send(couponCode ? { couponCode } : {});
  }

  it("is all zeros on a fresh store", async () => {
    const res = await request(ctx.app).get("/admin/report");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      totalOrders: 0,
      revenue: { grossCents: 0, discountCents: 0, netCents: 0 },
      coupons: {
        generated: 0,
        available: 0,
        redeemed: 0,
        byKind: { milestone: 0, manual: 0 },
      },
      rewards: {
        nthOrder: 2,
        ordersPlaced: 0,
        latestMilestone: 0,
        eligibleForGeneration: false,
        ordersUntilNextMilestone: 2,
      },
    });
    expect(
      res.body.products.every(
        (p: { quantitySold: number }) => p.quantitySold === 0,
      ),
    ).toBe(true);
  });

  it("reconciles with the orders and coupons the API returns, including failed attempts", async () => {
    await checkout({ "classic-tee": 2, "wool-beanie": 1 }); // 3998 + 1250 = 5248
    await checkout({ "denim-jacket": 1 }); // 7950
    const coupon = (await request(ctx.app).post("/admin/coupons")).body.code; // milestone 2
    await checkout({ "leather-wallet": 3 }, coupon); // 9999, 25% = 2499.75 -> 2500
    await checkout({ "limited-edition-print": 4 }); // fails: only 3 in stock (rejected at add + checkout)
    await checkout({ "classic-tee": 1 }, coupon); // fails: coupon already redeemed
    await request(ctx.app).post("/admin/coupons"); // milestone 2 already rewarded; 3 orders -> no new coupon

    const report = (await request(ctx.app).get("/admin/report")).body;
    const orders = (await request(ctx.app).get("/admin/orders")).body
      .orders as {
      subtotalCents: number;
      discountCents: number;
      totalCents: number;
      items: { productId: string; quantity: number }[];
    }[];
    const coupons = (await request(ctx.app).get("/admin/coupons")).body
      .coupons as { status: string }[];

    expect(report.totalOrders).toBe(3);
    expect(report.totalOrders).toBe(orders.length);
    expect(report.revenue).toEqual({
      grossCents: 5248 + 7950 + 9999,
      discountCents: 2500,
      netCents: 5248 + 7950 + 9999 - 2500,
    });
    expect(report.revenue.grossCents).toBe(
      orders.reduce((s, o) => s + o.subtotalCents, 0),
    );
    expect(report.revenue.discountCents).toBe(
      orders.reduce((s, o) => s + o.discountCents, 0),
    );
    expect(report.revenue.netCents).toBe(
      orders.reduce((s, o) => s + o.totalCents, 0),
    );

    const sold = Object.fromEntries(
      report.products.map((p: { productId: string; quantitySold: number }) => [
        p.productId,
        p.quantitySold,
      ]),
    );
    expect(sold).toMatchObject({
      "classic-tee": 2,
      "wool-beanie": 1,
      "denim-jacket": 1,
      "leather-wallet": 3,
      "limited-edition-print": 0,
    });
    for (const p of report.products as {
      productId: string;
      quantitySold: number;
    }[]) {
      const fromOrders = orders
        .flatMap((o) => o.items)
        .filter((i) => i.productId === p.productId)
        .reduce((s, i) => s + i.quantity, 0);
      expect(p.quantitySold).toBe(fromOrders);
    }

    expect(report.coupons).toEqual({
      generated: 1,
      available: 0,
      redeemed: 1,
      byKind: { milestone: 1, manual: 0 },
    });
    expect(report.coupons.generated).toBe(coupons.length);
    expect(report.coupons.redeemed).toBe(
      coupons.filter((c) => c.status === "redeemed").length,
    );
  });

  it("does not mutate state when requested repeatedly", async () => {
    await checkout({ "classic-tee": 1 });
    await checkout({ "classic-tee": 1 });
    const changesBefore = ctx.db
      .prepare("SELECT total_changes()")
      .pluck()
      .get();

    const first = await request(ctx.app).get("/admin/report");
    const second = await request(ctx.app).get("/admin/report");

    expect(ctx.db.prepare("SELECT total_changes()").pluck().get()).toBe(
      changesBefore,
    );
    const { generatedAt: _a, ...a } = first.body;
    const { generatedAt: _b, ...b } = second.body;
    expect(a).toEqual(b);
    // In particular, reporting an eligible milestone does not generate a coupon.
    expect(a.rewards.eligibleForGeneration).toBe(true);
    expect(a.coupons.generated).toBe(0);
  });

  it("counts manual coupons and breaks coupons down by kind", async () => {
    await checkout({ "classic-tee": 1 });
    await checkout({ "classic-tee": 1 });
    await request(ctx.app).post("/admin/coupons"); // milestone 2
    const manual = (
      await request(ctx.app)
        .post("/admin/coupons/manual")
        .send({ discountPercent: 50 })
    ).body.code;
    await request(ctx.app)
      .post("/admin/coupons/manual")
      .send({ discountPercent: 5, code: "SPARE" });
    await checkout({ "denim-jacket": 1 }, manual); // 7950, 50% off

    const report = (await request(ctx.app).get("/admin/report")).body;
    const coupons = (await request(ctx.app).get("/admin/coupons")).body
      .coupons as { kind: string; status: string }[];

    expect(report.coupons).toEqual({
      generated: 3,
      available: 2,
      redeemed: 1,
      byKind: { milestone: 1, manual: 2 },
    });
    expect(report.coupons.byKind.manual).toBe(
      coupons.filter((c) => c.kind === "manual").length,
    );
    expect(report.revenue.discountCents).toBe(3975);
  });
});
