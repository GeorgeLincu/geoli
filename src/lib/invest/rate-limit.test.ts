import { describe, it, expect } from 'vitest';
import { retryDelayMs, yearRange } from './rate-limit';

describe('rate limit helpers', () => {
  it('uses Retry-After (capped) or backs off', () => {
    expect(retryDelayMs('5', 0)).toBe(5000);
    expect(retryDelayMs('120', 0)).toBe(15000);
    expect(retryDelayMs(null, 0)).toBe(3000);
    expect(retryDelayMs('soon', 1)).toBe(6000);
    expect(retryDelayMs(null, 5)).toBe(15000);
  });
  it('builds a bounded year range', () => {
    expect(yearRange(2019, 2022)).toEqual([2019, 2020, 2021, 2022]);
    expect(yearRange(2022, 2019)).toEqual([]);
    expect(yearRange(NaN, 2020)).toEqual([]);
    expect(yearRange(1900, 2026)).toEqual([]);
  });
});
