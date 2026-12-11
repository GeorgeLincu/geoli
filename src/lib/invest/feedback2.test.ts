// Invented data only.
import { describe, it, expect } from 'vitest';
import { matchTarget, computeDrift, type Holding } from './portfolio';
import { pastCoupons } from './gov-bonds';
import { gainsByYear } from './gains';
import { computeLedger } from './ledger';
import { tableFx } from './fx';
import { manualPrices } from './prices';
import { inputsFromSettings } from './projection';
import { buildTaxYear } from './tax-ro';
import { emptyData, type InvestData, type TargetAllocation, type TaxRuleSet } from './types';

const fx = tableFx([{ date: '2020-01-01', currency: 'EUR', ron: 5 }]);

describe('allocation: bond target covers government bonds', () => {
  const targets: TargetAllocation[] = [
    { id: 'e', label: 'Acțiuni', assetClass: 'equity', weight: 0.85 },
    { id: 'b', label: 'Obligațiuni', assetClass: 'bond', weight: 0.15 },
  ];
  const holding = (assetClass: Holding['assetClass'], valueEur: number) => ({ assetClass, region: 'romania', instrumentId: 'x', valueEur } as unknown as Holding);
  it('matches gov_bond to a bond row when there is no gov_bond row', () => {
    expect(matchTarget(holding('gov_bond', 1), targets)?.id).toBe('b');
    const d = computeDrift([holding('equity', 850), holding('gov_bond', 150)], targets);
    expect(d.unmatched).toBe(0);
    expect(d.rows.find(r => r.target.id === 'b')!.actualWeight).toBeCloseTo(0.15);
  });
  it('an exact gov_bond row still wins', () => {
    expect(matchTarget(holding('gov_bond', 1), [...targets, { id: 'g', label: 'TS', assetClass: 'gov_bond', weight: 0 }])?.id).toBe('g');
  });
});

const bondData = (): InvestData => ({
  ...emptyData(),
  accounts: [{ id: 'tv', name: 'Broker RO', type: 'ro_broker', currency: 'RON' }],
  instruments: [{ id: 'b', ticker: 'R3202AE', name: 'Bond', assetClass: 'gov_bond', region: 'romania', currency: 'EUR', maturity: '2032-02-10', coupon: 0.05, faceValue: 100 }],
  transactions: [{ id: 't1', date: '2024-03-01', type: 'buy', accountId: 'tv', instrumentId: 'b', quantity: 10, price: 100, currency: 'EUR' }],
});

describe('past coupons', () => {
  it('lists coupons since the first purchase and marks recorded ones', () => {
    const d = bondData();
    d.transactions.push({ id: 'i1', date: '2025-02-12', type: 'interest', accountId: 'tv', instrumentId: 'b', amount: 50, currency: 'EUR' });
    const list = pastCoupons(d, date => computeLedger(d, fx, date), '2026-12-11');
    expect(list.map(c => [c.date, c.recorded])).toEqual([['2026-02-10', false], ['2025-02-10', true]]);
    expect(list[0].amount).toBeCloseTo(50);
  });
});

describe('gains by year', () => {
  it('realized, unrealized at year end and gov-bond interest', () => {
    const d: InvestData = {
      ...bondData(),
      instruments: [...bondData().instruments, { id: 'e', name: 'ETF', assetClass: 'equity', region: 'global', currency: 'EUR' }],
      transactions: [
        ...bondData().transactions,
        { id: 'e1', date: '2024-01-10', type: 'buy', accountId: 'tv', instrumentId: 'e', quantity: 10, price: 10, currency: 'EUR' },
        { id: 'e2', date: '2025-06-10', type: 'sell', accountId: 'tv', instrumentId: 'e', quantity: 5, price: 14, currency: 'EUR' },
        { id: 'i1', date: '2025-02-10', type: 'interest', accountId: 'tv', instrumentId: 'b', amount: 50, currency: 'EUR' },
      ],
    };
    const prices = manualPrices([{ instrumentId: 'e', date: '2024-12-31', price: 12 }, { instrumentId: 'e', date: '2025-12-31', price: 15 }]);
    const g = gainsByYear(d, fx, prices, '2026-12-11');
    const y2024 = g.find(x => x.year === 2024)!, y2025 = g.find(x => x.year === 2025)!;
    expect(y2024.unrealizedEndEur).toBeCloseTo(20); // 10 × (12 − 10); bond at face = cost → 0
    expect(y2025.realizedRon).toBeCloseTo(100); // 5 × (14 − 10) × 5
    expect(y2025.unrealizedEndEur).toBeCloseTo(25); // 5 × (15 − 10)
    expect(y2025.unrealizedChangeEur).toBeCloseTo(5);
    expect(y2025.interestExemptRon).toBeCloseTo(250);
  });
});

describe('optional exemption of government-bond sale gains', () => {
  it('skips the sale only when cg.govExempt is set', () => {
    const d = bondData();
    d.transactions.push({ id: 's', date: '2026-05-01', type: 'sell', accountId: 'tv', instrumentId: 'b', quantity: 10, price: 105, currency: 'EUR' });
    const ledger = computeLedger(d, fx);
    const base = { year: 2026, ledger, accounts: d.accounts, instruments: d.instruments, transactions: d.transactions, fx, averages: new Map() };
    const set = (exempt: boolean): TaxRuleSet => ({ year: 2026, confirmed: true, params: { 'cg.ro.rateLong': { value: 0.03 }, 'cg.ro.rateShort': { value: 0.06 }, 'cg.ro.holdDays': { value: 365 }, ...(exempt ? { 'cg.govExempt': { value: 1 } } : {}) } });
    const taxed = buildTaxYear({ ...base, set: set(false) });
    const free = buildTaxYear({ ...base, set: set(true) });
    expect(taxed.aggregates.roNetGainRon).toBeGreaterThan(0);
    expect(free.aggregates.roNetGainRon).toBe(0);
    expect(free.sales[0].exempt).toBe(true);
  });
});

describe('plan: own expected return', () => {
  it('replaces the class-based return', () => {
    const s = { baseCurrency: 'EUR' as const, birthYear: 1990, manualCapital: 1000, monthlyContribution: 100, yearsToInvest: 20, retirementSpending: 20000, projection: { returnOverride: 0.03 } };
    const targets: TargetAllocation[] = [{ id: 'e', label: 'Acțiuni', assetClass: 'equity', weight: 1 }];
    expect(inputsFromSettings(s, targets, 2026).inputs!.realReturn).toBe(0.03);
  });
});
