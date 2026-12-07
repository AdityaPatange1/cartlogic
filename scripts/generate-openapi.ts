/**
 * Write the OpenAPI document to docs/openapi.json. Run with `npm run openapi`.
 * The test suite fails if the committed file is out of date.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openApiDocument } from '../src/api/openapi.ts';

export const OPENAPI_FILE = path.resolve(import.meta.dirname, '../docs/openapi.json');

export function renderOpenApi(): string {
  return `${JSON.stringify(openApiDocument(), null, 2)}\n`;
}

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_FILE, renderOpenApi());
  console.log(`Wrote ${path.relative(process.cwd(), OPENAPI_FILE)}`);
}
