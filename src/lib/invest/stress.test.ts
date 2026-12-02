import { describe, it, expect } from 'vitest';
import { stressTest, normalizeShocks, clampShock, partsFromClasses, DEFAULT_SHOCKS } from './stress';

describe('stressTest', () => {
  it('shocks only the chosen classes', () => {
    const r = stressTest({ equity: 100_000, gov_bond: 20_000, cash: 10_000, debts: -30_000 }, { equity: 0.4 });
    expect(r.before).toBe(100_000);
    expect(r.after).toBe(60_000);
    expect(r.loss).toBe(40_000);
    expect(r.lossPct).toBeCloseTo(0.4);
    expect(r.lines.find(l => l.key === 'debts')!.after).toBe(-30_000);
    expect(r.lines.find(l => l.key === 'gov_bond')!.loss).toBe(0);
  });
  it('never shocks cash, government bonds or debts even if asked', () => {
    const r = stressTest({ cash: 1000, gov_bond: 1000, debts: -500 }, { cash: 0.5, gov_bond: 0.5, debts: 0.5 } as never);
    expect(r.loss).toBe(0);
  });
  it('clamps shocks to 0–100 %', () => {
    expect(clampShock(-1)).toBe(0);
    expect(clampShock('x')).toBe(0);
    expect(clampShock(2)).toBe(1);
    expect(stressTest({ equity: 50 }, { equity: 5 }).after).toBe(0);
  });
  it('empty input gives zeros', () => {
    expect(stressTest({}, DEFAULT_SHOCKS)).toEqual({ before: 0, after: 0, loss: 0, lossPct: 0, lines: [] });
  });
});

describe('normalizeShocks / partsFromClasses', () => {
  it('drops unknown keys and bad values, defaults on garbage', () => {
    expect(normalizeShocks({ equity: 0.3, cash: 0.2, bond: -1, pension: 'a' })).toEqual({ equity: 0.3 });
    expect(normalizeShocks(null)).toEqual(DEFAULT_SHOCKS);
  });
  it('maps gold to other', () => {
    expect(partsFromClasses({ equity: 10, gold: 5, other: 1 })).toEqual({ equity: 10, other: 6 });
  });
});
