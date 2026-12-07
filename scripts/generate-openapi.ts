/**
 * Writes `docs/openapi.json` (`npm run openapi`). A test fails if the committed copy is stale.
 */
import fs from "node:fs";
import path from "node:path";
import prettier from "prettier";
import { openApiDocument } from "../src/api/openapi.ts";

/** Where the committed spec lives. */
export const OPENAPI_FILE = path.resolve(
  import.meta.dirname,
  "../docs/openapi.json",
);

/**
 * The spec as committed: JSON formatted by Prettier with the repository's config.
 *
 * @returns The JSON text.
 */
export async function renderOpenApi(): Promise<string> {
  const config = await prettier.resolveConfig(OPENAPI_FILE);
  return prettier.format(JSON.stringify(openApiDocument()), {
    ...config,
    filepath: OPENAPI_FILE,
  });
}

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_FILE, await renderOpenApi());
  console.log(`Wrote ${path.relative(process.cwd(), OPENAPI_FILE)}`);
}
