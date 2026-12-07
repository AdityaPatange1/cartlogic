/** Coupon settings: every nth order earns an x% coupon. */
export interface CouponConfig {
  /** `n`: every nth successfully placed order unlocks one coupon. */
  nthOrder: number;
  /** `x`: percentage discount granted by each coupon. */
  discountPercent: number;
}

/** App configuration. */
export interface Config {
  /** HTTP port (`PORT`, default 3000). */
  port: number;
  /** SQLite file (`DATABASE_PATH`, default `./data/cartlogic.db`). */
  databasePath: string;
  /** `COUPON_NTH_ORDER` (default 5) and `COUPON_DISCOUNT_PERCENT` (default 10). */
  coupon: CouponConfig;
}

/**
 * Read a positive integer from the environment.
 *
 * @param name - Variable name.
 * @param fallback - Used when it's unset or empty.
 * @returns The value.
 * @throws Error If it's set but not a positive integer.
 */
function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/**
 * Load config from environment variables (a `.env` file is picked up if present).
 *
 * @returns The config.
 * @throws Error On invalid values, so we never start with a surprising setup.
 */
export function loadConfig(): Config {
  const discountPercent = intFromEnv("COUPON_DISCOUNT_PERCENT", 10);
  if (discountPercent > 100) {
    throw new Error(
      `COUPON_DISCOUNT_PERCENT must be between 1 and 100, got ${discountPercent}`,
    );
  }
  return {
    port: intFromEnv("PORT", 3000),
    databasePath: process.env["DATABASE_PATH"] || "./data/cartlogic.db",
    coupon: {
      nthOrder: intFromEnv("COUPON_NTH_ORDER", 5),
      discountPercent,
    },
  };
}
