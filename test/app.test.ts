import type { Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DB } from "../src/db/index.ts";
import { buildTestApp } from "./helpers.ts";

describe("app", () => {
  let app: Express;
  let db: DB;

  beforeEach(() => {
    ({ app, db } = buildTestApp());
  });

  afterEach(() => {
    db.close();
  });

  it("GET / returns hello world", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: "Hello, World!" });
  });

  it("GET /health reports the database as reachable", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "ok" });
  });

  it("returns a structured 404 for unknown routes", async () => {
    const res = await request(app).get("/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("returns INVALID_JSON for malformed request bodies", async () => {
    const res = await request(app)
      .post("/")
      .set("Content-Type", "application/json")
      .send('{"bad":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});
