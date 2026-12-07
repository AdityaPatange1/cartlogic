import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import type { Config, CouponConfig } from '../src/config.ts';
import { openDatabase, type DB } from '../src/db/index.ts';

export interface TestContext {
  app: Express;
  db: DB;
  config: Config;
}

/** Build an app on a fresh in-memory database (seeded by migrations). Each call is fully isolated. */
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
