import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import { openDatabase, type DB } from '../src/db/index.ts';

/** Build an app backed by a fresh in-memory database. Each call is fully isolated. */
export function buildTestApp(): { app: Express; db: DB } {
  const db = openDatabase(':memory:');
  const app = createApp({ db });
  return { app, db };
}
