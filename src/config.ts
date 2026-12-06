export interface CouponConfig {
  /** `n`: every nth successfully placed order unlocks one coupon. */
  nthOrder: number;
  /** `x`: percentage discount granted by each coupon. */
  discountPercent: number;
}

export interface Config {
  port: number;
  databasePath: string;
  coupon: CouponConfig;
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig(): Config {
  const discountPercent = intFromEnv('COUPON_DISCOUNT_PERCENT', 10);
  if (discountPercent > 100) {
    throw new Error(`COUPON_DISCOUNT_PERCENT must be between 1 and 100, got ${discountPercent}`);
  }
  return {
    port: intFromEnv('PORT', 3000),
    databasePath: process.env['DATABASE_PATH'] || './data/cartlogic.db',
    coupon: {
      nthOrder: intFromEnv('COUPON_NTH_ORDER', 5),
      discountPercent,
    },
  };
}
