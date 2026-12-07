/**
 * Shared test fixtures.
 */
import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import type { Config, CouponConfig } from '../src/config.ts';
import { openDatabase, type DB } from '../src/db/index.ts';

/** An isolated application under test. */
export interface TestContext {
  /** The Express app, with OpenAPI contract checking enabled. Pass it to Supertest. */
  app: Express;
  /** Its private in-memory database, for direct assertions. Close it in `afterEach`. */
  db: DB;
  /** The config the app was built with. Coupon settings may be mutated to simulate a config change. */
  config: Config;
}

/**
 * Build an app on a fresh in-memory database, migrated and seeded. Each call is fully isolated.
 * Every JSON response is checked against the OpenAPI contract, so any test doubles as a contract test.
 *
 * @example
 * const ctx = buildTestApp({ nthOrder: 2 }); // a coupon milestone every 2 orders
 *
 * @param coupon - Overrides for the coupon settings (defaults: n = 5, x = 10).
 * @returns The app, its database and its config.
 */
export function buildTestApp(coupon: Partial<CouponConfig> = {}): TestContext {
  const config: Config = {
    port: 0,
    databasePath: ':memory:',
    coupon: { nthOrder: 5, discountPercent: 10, ...coupon },
  };
  const db = openDatabase(config.databasePath);
  const app = createApp({ db, config, validateResponses: true });
  return { app, db, config };
}
