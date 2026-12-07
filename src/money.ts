/**
 * Money helpers. Everything is integer cents, so there's no floating-point rounding, and
 * overflow fails loudly instead of losing precision.
 */

/** The one currency we deal in. */
export const CURRENCY = "USD";

/**
 * Make sure a money value is a non-negative safe integer.
 *
 * @param value - Amount or quantity.
 * @param label - Name for the error message.
 * @throws RangeError If it's negative, fractional or too large.
 */
function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${label} must be a non-negative safe integer number of cents, got ${value}`,
    );
  }
}

/**
 * Price × quantity, overflow-checked.
 *
 * @param unitPriceCents - Unit price in cents.
 * @param quantity - Units.
 * @returns Line total in cents.
 * @throws RangeError On invalid input or overflow.
 */
export function lineTotal(unitPriceCents: number, quantity: number): number {
  assertCents(unitPriceCents, "unitPriceCents");
  assertCents(quantity, "quantity");
  const total = unitPriceCents * quantity;
  assertCents(total, "line total");
  return total;
}

/**
 * Add up cent amounts exactly.
 *
 * @param values - Amounts in cents.
 * @returns The total (0 for an empty list).
 * @throws RangeError On invalid input or overflow.
 */
export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    assertCents(v, "amount");
    total += v;
  }
  assertCents(total, "sum");
  return total;
}

/**
 * `percent`% of an amount, rounded half-up to the cent and never more than the amount.
 * e.g. 10% of 1995 → 200, 10% of 1994 → 199.
 *
 * @param amountCents - Amount in cents (an order subtotal).
 * @param percent - Whole percent, 0–100.
 * @returns The discount in cents.
 * @throws RangeError On invalid input.
 */
export function percentDiscount(amountCents: number, percent: number): number {
  assertCents(amountCents, "amountCents");
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError(
      `percent must be an integer in [0, 100], got ${percent}`,
    );
  }
  const scaled = amountCents * percent; // exact: both are integers
  assertCents(scaled, "scaled amount");
  const discount = Math.floor((scaled + 50) / 100); // half-up on a non-negative integer
  return Math.min(discount, amountCents);
}
