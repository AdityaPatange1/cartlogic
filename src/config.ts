/**
 * Application configuration, read once at startup from environment variables. A local `.env` is
 * loaded by Node's `--env-file-if-exists`. Invalid values stop the process rather than running with
 * surprising defaults.
 */

/** Coupon reward settings: every n-th order reaches a milestone worth an x% coupon. */
export interface CouponConfig {
  /** `n`: every nth successfully placed order unlocks one coupon. */
  nthOrder: number;
  /** `x`: percentage discount granted by each coupon. */
  discountPercent: number;
}

/** The complete application configuration. */
export interface Config {
  /** HTTP port to listen on (`PORT`, default 3000). */
  port: number;
  /** SQLite database file (`DATABASE_PATH`, default `./data/cartlogic.db`), or `:memory:`. */
  databasePath: string;
  /** Coupon reward settings (`COUPON_NTH_ORDER`, default 5; `COUPON_DISCOUNT_PERCENT`, default 10). */
  coupon: CouponConfig;
}

/**
 * Read a positive integer from an environment variable.
 *
 * @param name - Environment variable name.
 * @param fallback - Value to use when the variable is unset or empty.
 * @returns The parsed value, or `fallback`.
 * @throws Error When the variable is set but isn't a positive integer.
 */
function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/**
 * Load and validate the configuration from `process.env`.
 *
 * @example
 * // COUPON_NTH_ORDER=2 COUPON_DISCOUNT_PERCENT=25 npm start
 * loadConfig().coupon // { nthOrder: 2, discountPercent: 25 }
 *
 * @returns The validated configuration.
 * @throws Error When a numeric variable isn't a positive integer, or the discount is above 100.
 */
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
