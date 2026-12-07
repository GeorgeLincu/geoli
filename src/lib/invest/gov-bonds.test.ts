// Invented data only.
import { describe, it, expect } from 'vitest';
import { parseRoBondTicker, isGovBond, bondCashflows, flowsByYear, setTransactionsCurrency } from './gov-bonds';
import { computeLedger, yearTotals } from './ledger';
import { tableFx } from './fx';
import { emptyData, type InvestData } from './types';

describe('parseRoBondTicker', () => {
  it('reads maturity month and currency', () => {
    expect(parseRoBondTicker('R3202AE')).toEqual({ maturityMonth: '2032-02', currency: 'EUR' });
    expect(parseRoBondTicker('r2802a')).toEqual({ maturityMonth: '2028-02', currency: 'RON' });
  });
  it('ignores other tickers', () => {
    for (const t of ['TVBETETF', 'R32', 'R3213AE', 'VWCE', undefined]) expect(parseRoBondTicker(t)).toBeNull();
  });
});

const bondData = (): InvestData => ({
  ...emptyData(),
  accounts: [{ id: 'tv', name: 'Broker RO', type: 'ro_broker', currency: 'RON' }],
  instruments: [
    { id: 'b', ticker: 'R3202AE', name: 'Bond EUR', assetClass: 'gov_bond', region: 'romania', currency: 'EUR', maturity: '2032-02-10', coupon: 0.05, faceValue: 100 },
    { id: 'e', ticker: 'ETF1', name: 'ETF RO', assetClass: 'equity', region: 'romania', currency: 'RON' },
  ],
  transactions: [
    { id: 't1', date: '2026-03-01', type: 'buy', accountId: 'tv', instrumentId: 'b', quantity: 10, price: 100, currency: 'EUR' },
  ],
});
const fx = tableFx([{ date: '2020-01-01', currency: 'EUR', ron: 5 }]);

describe('bondCashflows', () => {
  it('yearly coupons in the maturity month until maturity, then the principal', () => {
    const d = bondData();
    const flows = bondCashflows(d, computeLedger(d, fx), '2026-12-07');
    const coupons = flows.filter(f => f.kind === 'coupon');
    expect(coupons.map(f => f.date)).toEqual(['2027-02-10', '2028-02-10', '2029-02-10', '2030-02-10', '2031-02-10', '2032-02-10']);
    expect(coupons[0].amount).toBeCloseTo(50); // 10 × 100 × 5%
    expect(flows.at(-1)).toMatchObject({ date: '2032-02-10', kind: 'principal', amount: 1000, currency: 'EUR' });
    expect(isGovBond(d.instruments[0])).toBe(true);
    expect(isGovBond(d.instruments[1])).toBe(false);
  });
  it('twice a year when the calendar says so; totals per year', () => {
    const d = { ...bondData(), calendar: { bonds: [{ instrumentId: 'b', frequency: 2 as const }] } };
    const flows = bondCashflows(d, computeLedger(d, fx), '2031-12-31');
    expect(flows.filter(f => f.kind === 'coupon').map(f => f.date)).toEqual(['2032-02-10']);
    const years = flowsByYear(bondCashflows(d, computeLedger(d, fx), '2030-12-31'));
    expect(years.map(y => y.year)).toEqual([2031, 2032]);
    expect(years[0].coupons.EUR).toBeCloseTo(50); // Feb + Aug 2031, 25 each
  });
});

describe('bulk currency + all-years realized', () => {
  it('changes only the selected transactions', () => {
    const d = bondData();
    d.transactions.push({ id: 't2', date: '2026-03-02', type: 'buy', accountId: 'tv', instrumentId: 'e', quantity: 1, price: 50, currency: 'EUR' });
    expect(setTransactionsCurrency(d, new Set(['t2']), 'RON')).toBe(1);
    expect(d.transactions.map(t => t.currency)).toEqual(['EUR', 'RON']);
  });
  it('yearTotals(null) adds every year', () => {
    const d: InvestData = {
      ...emptyData(),
      accounts: [{ id: 'a', name: 'A', type: 'ro_broker', currency: 'RON' }],
      instruments: [{ id: 'e', name: 'ETF', assetClass: 'equity', region: 'romania', currency: 'RON' }],
      transactions: [
        { id: '1', date: '2024-01-10', type: 'buy', accountId: 'a', instrumentId: 'e', quantity: 10, price: 10, currency: 'RON' },
        { id: '2', date: '2024-06-10', type: 'sell', accountId: 'a', instrumentId: 'e', quantity: 5, price: 12, currency: 'RON' },
        { id: '3', date: '2025-06-10', type: 'sell', accountId: 'a', instrumentId: 'e', quantity: 5, price: 14, currency: 'RON' },
      ],
    };
    const l = computeLedger(d, fx);
    expect(yearTotals(l, 2024).netGainRon).toBeCloseTo(10);
    expect(yearTotals(l, null).netGainRon).toBeCloseTo(30);
  });
});
