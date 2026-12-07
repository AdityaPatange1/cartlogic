import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Enforces the layering: routes → services → DataStore (src/db) → SQLite driver, with the domain
 * models (src/models) as a shared, type-only vocabulary underneath both services and src/db.
 *
 * - SQL and the driver live only in src/db.
 * - Services see persistence only through the DataStore interface (type-only).
 * - Routes never touch persistence except to receive the DataStore type.
 * - src/db does not depend on the layers above it (services, routes, API schemas, HTTP errors).
 * - Models are a type-only leaf: one model (exported interface) per file, no runtime code, no
 *   imports from outside src/models. Everyone else imports them as types.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "src");

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

interface Import {
  target: string; // project-relative path for relative imports, or the package name
  typeOnly: boolean;
}

function importsOf(file: string): Import[] {
  const source = fs.readFileSync(file, "utf8");
  return [
    ...source.matchAll(
      /^(?:import|export)\s+(type\s+)?[^;]*?\sfrom\s+(['"])([^'"]+)\2/gms,
    ),
  ].map(([, type, , spec = ""]) => ({
    target: spec.startsWith(".")
      ? path.relative(ROOT, path.resolve(path.dirname(file), spec))
      : spec,
    typeOnly: Boolean(type),
  }));
}

/** Code with comments removed, so prose that mentions SQL keywords doesn't count. */
function code(file: string): string {
  return fs
    .readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const SQL =
  /\b(SELECT\s+[\s\S]+?\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b|\.prepare\(|\.exec\(|\.pragma\(/;

const rel = (file: string) => path.relative(ROOT, file);
const layer = (name: string) => filesUnder(path.join(SRC, name));

describe("architecture", () => {
  it("keeps SQL and driver calls inside src/db", () => {
    const offenders = filesUnder(SRC)
      .filter((f) => !rel(f).startsWith("src/db/"))
      .filter(
        (f) =>
          SQL.test(code(f)) ||
          importsOf(f).some((i) => i.target === "better-sqlite3"),
      )
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("lets services reach persistence only through the DataStore interface", () => {
    const violations = layer("services").flatMap((f) =>
      importsOf(f)
        .filter(
          (i) =>
            i.target.startsWith("src/db/") &&
            !(i.target === "src/db/store.ts" && i.typeOnly),
        )
        .map(
          (i) => `${rel(f)} imports ${i.target}${i.typeOnly ? " (type)" : ""}`,
        ),
    );
    expect(violations).toEqual([]);
  });

  it("keeps routes free of persistence details", () => {
    const violations = layer("routes").flatMap((f) =>
      importsOf(f)
        .filter(
          (i) =>
            i.target.startsWith("src/db/") &&
            !(i.target === "src/db/store.ts" && i.typeOnly),
        )
        .map((i) => `${rel(f)} imports ${i.target}`),
    );
    expect(violations).toEqual([]);
  });

  it("keeps src/db independent of the layers above it", () => {
    const upper = [
      "src/services/",
      "src/routes/",
      "src/api/",
      "src/errors.ts",
      "src/app.ts",
      "src/validation.ts",
    ];
    const violations = layer("db").flatMap((f) =>
      importsOf(f)
        .filter((i) => upper.some((u) => i.target.startsWith(u)))
        .map((i) => `${rel(f)} imports ${i.target}`),
    );
    expect(violations).toEqual([]);
  });

  it("keeps models a type-only leaf with exactly one model per file", () => {
    const violations = layer("models").flatMap((f) => {
      const problems: string[] = [];
      const src = code(f);
      for (const i of importsOf(f)) {
        if (!i.target.startsWith("src/models/"))
          problems.push(`imports ${i.target}`);
        if (!i.typeOnly)
          problems.push(`has a non-type import/export of ${i.target}`);
      }
      if (
        /^\s*export\s+(const|let|var|function|class|enum|default)\b/m.test(src)
      )
        problems.push("contains runtime code");
      const interfaces = src.match(/^\s*export\s+interface\s+\w+/gm) ?? [];
      if (path.basename(f) !== "index.ts" && interfaces.length !== 1) {
        problems.push(
          `exports ${interfaces.length} interfaces, expected exactly 1`,
        );
      }
      return problems.map((p) => `${rel(f)} ${p}`);
    });
    expect(violations).toEqual([]);
  });

  it("imports models as types only, everywhere", () => {
    const violations = filesUnder(SRC)
      .filter((f) => !rel(f).startsWith("src/models/"))
      .flatMap((f) =>
        importsOf(f)
          .filter((i) => i.target.startsWith("src/models/") && !i.typeOnly)
          .map((i) => `${rel(f)} imports ${i.target}`),
      );
    expect(violations).toEqual([]);
  });

  it("detects violations (sanity check of the rules themselves)", () => {
    expect(SQL.test(`db.prepare('SELECT id FROM products')`)).toBe(true);
    expect(SQL.test("UPDATE products SET inventory = 0")).toBe(true);
    expect(SQL.test("store.products.update(id, changes, now)")).toBe(false);
    const checkoutService = path.join(SRC, "services", "checkout.ts");
    expect(importsOf(checkoutService)).toContainEqual({
      target: "src/db/store.ts",
      typeOnly: true,
    });
  });
});
