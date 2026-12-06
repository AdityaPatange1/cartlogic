import { describe, expect, it } from 'vitest';
import { lineTotal, percentDiscount, sumCents } from '../src/money.ts';

describe('money', () => {
  it('rounds percentage discounts half-up to the cent', () => {
    expect(percentDiscount(1999, 10)).toBe(200); // 199.9
    expect(percentDiscount(1995, 10)).toBe(200); // 199.5 -> up
    expect(percentDiscount(1994, 10)).toBe(199); // 199.4
    expect(percentDiscount(5, 10)).toBe(1); // 0.5 -> up
    expect(percentDiscount(4, 10)).toBe(0); // 0.4
  });

  it('is exact where floating point is not', () => {
    // 0.1 + 0.2 style errors: 3 x $0.10 with 15% off, done in floats, gives 0.045 -> fragile rounding.
    expect(percentDiscount(sumCents([10, 10, 10]), 15)).toBe(5); // 4.5 -> 5
    expect(sumCents([10, 20])).toBe(30);
  });

  it('never discounts more than the amount', () => {
    expect(percentDiscount(1234, 100)).toBe(1234);
    expect(percentDiscount(0, 50)).toBe(0);
  });

  it('rejects invalid inputs instead of producing wrong money', () => {
    expect(() => percentDiscount(-1, 10)).toThrow(RangeError);
    expect(() => percentDiscount(100, 101)).toThrow(RangeError);
    expect(() => percentDiscount(10.5, 10)).toThrow(RangeError);
    expect(() => lineTotal(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
  });

  it('computes line totals', () => {
    expect(lineTotal(3333, 3)).toBe(9999);
  });
});
