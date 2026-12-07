/**
 * Money is represented as integer minor units (cents) in a single currency. All arithmetic is
 * integer-only, so no floating-point rounding can occur. These helpers check that every input and
 * result is a safe integer, so an overflow fails loudly instead of silently losing precision.
 */

/** The single currency of every amount in the system (ISO-4217). */
export const CURRENCY = 'USD';

/**
 * Guard a money value: it must be a non-negative safe integer.
 *
 * @param value - The amount (or quantity) to check.
 * @param label - Name used in the error message.
 * @throws RangeError When `value` is negative, fractional, NaN, or beyond `Number.MAX_SAFE_INTEGER`.
 */
function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer number of cents, got ${value}`);
  }
}

/**
 * Total for one line: `unitPriceCents × quantity`, checked for overflow.
 *
 * @example
 * lineTotal(3333, 3) // 9999
 *
 * @param unitPriceCents - Unit price in integer cents.
 * @param quantity - Number of units (non-negative integer).
 * @returns The line total in integer cents.
 * @throws RangeError When an input or the result isn't a non-negative safe integer.
 */
export function lineTotal(unitPriceCents: number, quantity: number): number {
  assertCents(unitPriceCents, 'unitPriceCents');
  assertCents(quantity, 'quantity');
  const total = unitPriceCents * quantity;
  assertCents(total, 'line total');
  return total;
}

/**
 * Sum money amounts exactly, checking every addend and the total.
 *
 * @example
 * sumCents([10, 20]) // 30 (no 0.1 + 0.2 surprises)
 *
 * @param values - Amounts in integer cents.
 * @returns The total in integer cents (0 for an empty list).
 * @throws RangeError When any value or the total isn't a non-negative safe integer.
 */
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
 *
 * @param amountCents - The amount to discount (an order subtotal), in integer cents.
 * @param percent - Discount percentage, an integer from 0 to 100.
 * @returns The discount in integer cents, between 0 and `amountCents`.
 * @throws RangeError When the amount isn't a non-negative safe integer, or the percent isn't an integer in [0, 100].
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
