/**
 * Writes `docs/openapi.json` (`npm run openapi`). A test fails if the committed copy is stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openApiDocument } from '../src/api/openapi.ts';

/** Where the committed spec lives. */
export const OPENAPI_FILE = path.resolve(import.meta.dirname, '../docs/openapi.json');

/**
 * The spec as committed: pretty JSON plus a trailing newline.
 *
 * @returns The JSON text.
 */
export function renderOpenApi(): string {
  return `${JSON.stringify(openApiDocument(), null, 2)}\n`;
}

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_FILE, renderOpenApi());
  console.log(`Wrote ${path.relative(process.cwd(), OPENAPI_FILE)}`);
}
