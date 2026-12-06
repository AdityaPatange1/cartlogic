import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db/index.js';

/** Build an app backed by a fresh in-memory database. Each call is fully isolated. */
export function buildTestApp() {
  const db = openDatabase(':memory:');
  const app = createApp({ db });
  return { app, db };
}
