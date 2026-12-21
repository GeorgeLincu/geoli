// Invented data only.
import { describe, it, expect } from 'vitest';
import { balanceAfter, requiredMonthly, yearsToAmount, costOfDelay } from './projection';
import { compareFunds } from './costs';
import { projectPillar, yearlyPayout } from './pensions';
import { fullRebalance } from './rebalance';
import { tableFx } from './fx';
import type { Holding } from './portfolio';
import type { TargetAllocation } from './types';

const inp = { capital: 10_000, monthlyContribution: 500, contributionGrowth: 0, realReturn: 0.05 };

describe('plan quick calculators', () => {
  it('required monthly contribution reaches the target exactly', () => {
    const m = requiredMonthly(inp, 300_000, 25)!;
    expect(balanceAfter({ ...inp, monthlyContribution: m }, 25)).toBeCloseTo(300_000, 4);
    expect(requiredMonthly({ ...inp, capital: 1e6 }, 300_000, 25)).toBe(0);
    expect(requiredMonthly(inp, 300_000, 0)).toBeNull();
  });
  it('years to an amount is consistent with the balance', () => {
    const y = yearsToAmount(inp, 100_000)!;
    expect(balanceAfter(inp, Math.floor(y))).toBeLessThan(100_000);
    expect(balanceAfter(inp, Math.ceil(y))).toBeGreaterThanOrEqual(100_000);
    expect(yearsToAmount({ ...inp, monthlyContribution: 0, realReturn: 0 }, 100_000)).toBeNull();
  });
  it('a delay costs money and needs a higher contribution to catch up', () => {
    const c = costOfDelay(inp, 25, 5);
    expect(c.lost).toBeGreaterThan(0);
    expect(c.catchUpMonthly!).toBeGreaterThan(500);
    expect(costOfDelay(inp, 25, 0).lost).toBeCloseTo(0, 6);
  });
});

describe('compare two funds', () => {
  it('the cheaper fund ends higher; with equal costs the difference is 0', () => {
    const r = compareFunds({ start: 10_000, monthly: 300, years: 20, realReturn: 0.05, a: { ter: 0.0022 }, b: { ter: 0.015, buyFeePct: 0.01 } });
    expect(r.finalA).toBeGreaterThan(r.finalB);
    expect(r.costB).toBeGreaterThan(r.costA);
    const same = compareFunds({ start: 1000, monthly: 0, years: 10, realReturn: 0.05, a: { ter: 0.01 }, b: { ter: 0.01 } });
    expect(same.diff).toBeCloseTo(0, 9);
  });
});

describe('pillar projection', () => {
  it('grows with contributions; payout uses the capital up', () => {
    const s = projectPillar({ balance: 5000, monthly: 100, realReturn: 0.03, years: 20 });
    expect(s).toHaveLength(21);
    expect(s[20]).toBeGreaterThan(5000 + 100 * 12 * 20);
    expect(yearlyPayout(100_000, 10, 0)).toBe(10_000);
    // annuity-due: paying 1 a year for 10 years at 3% costs about 8.786
    expect(yearlyPayout(8.7861, 10, 0.03)).toBeCloseTo(1, 3);
  });
});

describe('full rebalance', () => {
  const fx = tableFx([{ date: '2020-01-01', currency: 'EUR', ron: 5 }]);
  const h = (key: string, assetClass: Holding['assetClass'], valueEur: number, cost: number): Holding => ({
    key, kind: 'position', accountId: 'a', instrumentId: key, assetClass, region: 'global', currency: 'EUR',
    quantity: valueEur / 10, price: 10, basis: 'market', value: valueEur, cost, unrealized: valueEur - cost, valueEur, valueRon: valueEur * 5,
  });
  const targets: TargetAllocation[] = [
    { id: 'e', label: 'Acțiuni', assetClass: 'equity', weight: 0.85 },
    { id: 'b', label: 'Obligațiuni', assetClass: 'bond', weight: 0.15 },
  ];
  it('sells the overweight row and buys the underweight one', () => {
    const p = fullRebalance([h('eq', 'equity', 950, 700), h('bd', 'gov_bond', 50, 50)], targets, 0, fx, '2026-12-21');
    expect(p.rows.find(r => r.target.id === 'e')!.deltaEur).toBeCloseTo(-100);
    expect(p.sells).toHaveLength(1);
    expect(p.sells[0].valueEur).toBeCloseTo(100);
    expect(p.sells[0].gain).toBeCloseTo(100 - (700 / 95) * 10, 6); // 10 units sold at cost 7.368…
    expect(p.buys[0]).toMatchObject({ targetId: 'b', instrumentId: 'bd' });
    expect(p.buys[0].amountEur).toBeCloseTo(100);
  });
  it('new money reduces what has to be sold', () => {
    const p = fullRebalance([h('eq', 'equity', 950, 700), h('bd', 'gov_bond', 50, 50)], targets, 600, fx, '2026-12-21');
    expect(p.sells).toHaveLength(0);
    expect(p.boughtEur).toBeCloseTo(600);
  });
});
