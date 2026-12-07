/**
 * Shared test setup.
 */
import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import type { Config, CouponConfig } from '../src/config.ts';
import { openDatabase, type DB } from '../src/db/index.ts';

/** An isolated app under test. */
export interface TestContext {
  /** The app, with response contract checks on. */
  app: Express;
  /** Its own in-memory database. Close it after the test. */
  db: DB;
  /** Its config (tests may tweak coupon settings). */
  config: Config;
}

/**
 * A fresh app on its own seeded in-memory database. Every response is contract-checked.
 *
 * @param coupon - Coupon setting overrides (defaults: n = 5, x = 10).
 * @returns The app, database and config.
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
