import fs from "node:fs";
import { Validator } from "@seriousme/openapi-schema-validator";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findViolation } from "../src/api/contract.ts";
import { OPERATIONS, openApiDocument } from "../src/api/openapi.ts";
import { ERROR_STATUS, type ErrorCode } from "../src/errors.ts";
import { OPENAPI_FILE, renderOpenApi } from "../scripts/generate-openapi.ts";
import { buildTestApp, type TestContext } from "./helpers.ts";

describe("OpenAPI document", () => {
  const doc = openApiDocument();

  it("is a valid OpenAPI 3.1 document", async () => {
    const spec = structuredClone(doc) as unknown as Parameters<
      Validator["validate"]
    >[0];
    const result = await new Validator().validate(spec);
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect(doc.openapi).toBe("3.1.0");
  });

  it("matches the committed docs/openapi.json (run `npm run openapi` after API changes)", async () => {
    expect(fs.readFileSync(OPENAPI_FILE, "utf8")).toBe(await renderOpenApi());
  });

  it("documents every operation with a unique operationId and an error response", () => {
    const ids = OPERATIONS.map((o) => {
      const operation = (
        doc.paths as Record<
          string,
          Record<string, { operationId: string; responses: object }>
        >
      )[o.path]?.[o.method.toLowerCase()];
      expect(operation, `${o.method} ${o.path}`).toBeDefined();
      expect(Object.keys(operation?.responses ?? {})).toContain("500");
      return operation?.operationId;
    });
    expect(new Set(ids).size).toBe(OPERATIONS.length);
  });

  it("documents every error code somewhere, always under its own HTTP status", () => {
    const documented = new Set<ErrorCode>();
    for (const op of OPERATIONS) {
      for (const [status, codes] of op.errorCodes) {
        for (const code of codes) {
          expect(ERROR_STATUS[code]).toBe(status);
          documented.add(code);
        }
      }
    }
    // NOT_FOUND applies to unknown routes, so it is described globally rather than per operation.
    const expected = (Object.keys(ERROR_STATUS) as ErrorCode[]).filter(
      (c) => c !== "NOT_FOUND",
    );
    expect([...documented].sort()).toEqual(expected.sort());
  });
});

describe("serving the specification", () => {
  let ctx: TestContext;
  beforeEach(() => {
    ctx = buildTestApp();
  });
  afterEach(() => ctx.db.close());

  it("serves the document at /openapi.json", async () => {
    const res = await request(ctx.app).get("/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(JSON.parse(await renderOpenApi()));
  });

  it("serves interactive documentation at /docs", async () => {
    const res = await request(ctx.app).get("/docs/");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("swagger-ui");
  });

  it("routes every documented operation (none fall through to NOT_FOUND)", async () => {
    for (const op of OPERATIONS) {
      const url = op.path.replace(/\{[^}]+\}/g, "x");
      const res = await request(ctx.app)[op.method.toLowerCase() as "get"](url);
      expect(res.body?.error?.code, `${op.method} ${op.path}`).not.toBe(
        "NOT_FOUND",
      );
    }
  });
});

/**
 * The contract checker runs on every response in the test suite (buildTestApp enables it). These
 * cases prove it actually rejects each kind of drift, so a passing suite means something.
 */
describe("response contract checker", () => {
  const product = {
    id: "classic-tee",
    name: "Classic Cotton T-Shirt",
    priceCents: 1999,
    inventory: 100,
  };
  const error = (code: string) => ({ error: { code, message: "x" } });

  it("accepts a conforming response", () => {
    expect(
      findViolation("GET", "/products/classic-tee", 200, product),
    ).toBeNull();
    expect(
      findViolation("GET", "/products/nope", 404, error("PRODUCT_NOT_FOUND")),
    ).toBeNull();
  });

  it("rejects a status the operation does not document", () => {
    expect(findViolation("GET", "/products/classic-tee", 201, product)).toMatch(
      /not a documented status/,
    );
  });

  it("rejects undocumented, missing or mistyped fields", () => {
    expect(
      findViolation("GET", "/products/classic-tee", 200, {
        ...product,
        secret: 1,
      }),
    ).toMatch(/does not match/);
    expect(
      findViolation("GET", "/products/classic-tee", 200, {
        ...product,
        priceCents: 19.99,
      }),
    ).toMatch(/priceCents/);
    const { inventory: _omit, ...missing } = product;
    expect(findViolation("GET", "/products/classic-tee", 200, missing)).toMatch(
      /inventory/,
    );
  });

  it("rejects an error code the operation does not document", () => {
    expect(
      findViolation("GET", "/products/nope", 404, error("CART_NOT_FOUND")),
    ).toMatch(/undocumented error code CART_NOT_FOUND/);
  });

  it("checks errors on unmatched routes use the code’s own status", () => {
    expect(findViolation("GET", "/nope", 404, error("NOT_FOUND"))).toBeNull();
    expect(findViolation("GET", "/nope", 400, error("NOT_FOUND"))).toMatch(
      /expected 404/,
    );
    expect(findViolation("GET", "/nope", 200, { hello: "world" })).toMatch(
      /undocumented route/,
    );
  });

  it("turns a violating response into a failing 500 at runtime", async () => {
    const ctx = buildTestApp();
    // Corrupt a product so the service returns a value the schema forbids. A negative price is
    // impossible through the API, so bypass the CHECK constraint directly for this test.
    ctx.db.pragma("ignore_check_constraints = ON");
    ctx.db
      .prepare(`UPDATE products SET price_cents = -5 WHERE id = 'classic-tee'`)
      .run();
    const res = await request(ctx.app).get("/products/classic-tee");
    expect(res.status).toBe(500);
    expect(res.body.error.message).toMatch(
      /OpenAPI contract violation: .*priceCents/,
    );
    ctx.db.close();
  });
});
