/**
 * Money is represented as integer minor units (cents) in a single currency. All arithmetic is
 * integer-only, so no floating-point rounding can occur. These helpers check that every input and
 * result is a safe integer, so an overflow fails loudly instead of silently losing precision.
 */

export const CURRENCY = 'USD';

function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer number of cents, got ${value}`);
  }
}

/** unitPriceCents × quantity, checked for overflow. */
export function lineTotal(unitPriceCents: number, quantity: number): number {
  assertCents(unitPriceCents, 'unitPriceCents');
  assertCents(quantity, 'quantity');
  const total = unitPriceCents * quantity;
  assertCents(total, 'line total');
  return total;
}

export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    assertCents(v, 'amount');
    total += v;
  }
  assertCents(total, 'sum');
  return total;
}

/**
 * Discount of `percent`% on `amountCents`, rounded half-up to the nearest cent and capped at the
 * amount, so the discounted total can never be negative.
 *
 *   percentDiscount(1999, 10) = round(199.9) = 200
 *   percentDiscount(1995, 10) = round(199.5) = 200   (half rounds up)
 *   percentDiscount(1994, 10) = round(199.4) = 199
 */
export function percentDiscount(amountCents: number, percent: number): number {
  assertCents(amountCents, 'amountCents');
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`percent must be an integer in [0, 100], got ${percent}`);
  }
  const scaled = amountCents * percent; // exact: both are integers
  assertCents(scaled, 'scaled amount');
  const discount = Math.floor((scaled + 50) / 100); // half-up on a non-negative integer
  return Math.min(discount, amountCents);
}
