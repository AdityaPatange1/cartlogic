function intFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig() {
  return {
    port: intFromEnv('PORT', 3000),
    databasePath: process.env.DATABASE_PATH || './data/cartlogic.db',
    coupon: {
      nthOrder: intFromEnv('COUPON_NTH_ORDER', 5),
      discountPercent: intFromEnv('COUPON_DISCOUNT_PERCENT', 10),
    },
  };
}
