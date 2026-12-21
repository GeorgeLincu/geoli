import { describe, it, expect } from 'vitest';
import { emptyData, type InvestData, type Transaction } from './types';
import { manualFx } from './fx';
import { manualPrices } from './prices';
import { performance, headline, benchmarkLine, priceEurOf, type PerfRow } from './performance';

// Invented test data only.
const fx = manualFx([
  { date: '2020-01-01', currency: 'EUR', ron: 5 },
  { date: '2020-01-01', currency: 'USD', ron: 4.5 },
  { date: '2025-06-01', currency: 'USD', ron: 5 },
]);

function data(transactions: Transaction[], prices: InvestData['prices'] = [], extra: Partial<InvestData> = {}): InvestData {
  return {
    ...emptyData(),
    accounts: [
      { id: 'a', name: 'Broker A', type: 'foreign_broker', currency: 'EUR' },
      { id: 'b', name: 'Broker B', type: 'foreign_broker', currency: 'EUR' },
      { id: 'p3', name: 'Pilon 3', type: 'pillar3', currency: 'RON' },
    ],
    instruments: [
      { id: 'w', name: 'World', assetClass: 'equity', region: 'global', currency: 'EUR' },
      { id: 'e', name: 'Europe', assetClass: 'equity', region: 'europe', currency: 'EUR' },
      { id: 'u', name: 'US', assetClass: 'equity', region: 'us', currency: 'USD' },
    ],
    transactions,
    prices,
    ...extra,
  };
}
const run = (d: InvestData, asOf: string) => performance(d, { fx, prices: manualPrices(d.prices ?? []) }, asOf);
const row = (rows: PerfRow[], key: string) => rows.find(r => r.key === key)!;

describe('performance per position', () => {
  it('one buy held two years: XIRR is the yearly rate, plain return the total', () => {
    const d = data([{ id: 't1', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, currency: 'EUR' }],
      [{ instrumentId: 'w', date: '2025-12-31', price: 121 }]);
    const r = run(d, '2026-01-01');
    const p = row(r.positions, 'a|w');
    expect(p.invested).toBe(1000);
    expect(p.value).toBeCloseTo(1210, 6);
    expect(p.gain).toBeCloseTo(210, 6);
    expect(p.simple).toBeCloseTo(0.21, 9);
    // 1000 → 1210 over 731 days (2024 is a leap year): 1.21^(365/731) − 1
    expect(p.xirr).toBeCloseTo(Math.pow(1.21, 365 / 731) - 1, 6);
    expect(headline(p)).toEqual({ value: p.xirr, annual: true });
    expect(p.share).toBeCloseTo(1, 9);
  });

  it('held under a year: the headline is the plain total return, not annualised', () => {
    const d = data([{ id: 't1', date: '2025-06-01', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, fees: 0, currency: 'EUR' }],
      [{ instrumentId: 'w', date: '2025-11-28', price: 110 }]);
    const p = run(d, '2025-12-01').positions[0];
    expect(p.days).toBe(183);
    expect(headline(p)).toEqual({ value: 0.1, annual: false });
    expect(p.xirr!).toBeGreaterThan(0.1); // the annualised rate is larger, which is why it isn't shown
  });

  it('total gain = value + sales + dividends − buys; realised and income split out', () => {
    const d = data([
      { id: 't1', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, fees: 2, currency: 'EUR' },
      { id: 't2', date: '2024-07-01', type: 'sell', accountId: 'a', instrumentId: 'w', quantity: 5, price: 120, fees: 1, currency: 'EUR' },
      { id: 't3', date: '2024-12-01', type: 'dividend', accountId: 'a', instrumentId: 'w', amount: 12, withheldTax: 2, currency: 'EUR' },
    ], [{ instrumentId: 'w', date: '2024-12-31', price: 130 }]);
    const p = run(d, '2025-01-01').positions[0];
    expect(p.invested).toBe(1002);           // 10 × 100 + 2 fee
    expect(p.returned).toBe(599 + 10);       // sale 600 − 1, dividend 12 − 2
    expect(p.value).toBe(650);               // 5 × 130
    expect(p.gain).toBeCloseTo(650 + 609 - 1002, 9); // 257
    expect(p.realized).toBeCloseTo(599 - 501, 9);    // proceeds − 5 × average cost 100,2
    expect(p.income).toBe(10);
    expect(p.open).toBe(true);
  });

  it('closed positions stay in the table with their realised gain', () => {
    const d = data([
      { id: 't1', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'e', quantity: 10, price: 50, currency: 'EUR' },
      { id: 't2', date: '2024-10-01', type: 'sell', accountId: 'a', instrumentId: 'e', quantity: 10, price: 40, currency: 'EUR' },
    ]);
    const p = run(d, '2025-03-01').positions[0];
    expect(p.open).toBe(false);
    expect(p.value).toBe(0);
    expect(p.gain).toBe(-100);
    expect(p.realized).toBe(-100);
    expect(p.simple).toBeCloseTo(-0.2, 9);
  });

  it('contribution of each position to the total gain (EUR and share), including a loser', () => {
    const d = data([
      { id: 't1', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, currency: 'EUR' },
      { id: 't2', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'e', quantity: 10, price: 100, currency: 'EUR' },
    ], [{ instrumentId: 'w', date: '2025-01-01', price: 130 }, { instrumentId: 'e', date: '2025-01-01', price: 90 }]);
    const r = run(d, '2025-01-02');
    expect(r.total.gain).toBeCloseTo(200, 9);
    expect(row(r.positions, 'a|w').share).toBeCloseTo(1.5, 9);
    expect(row(r.positions, 'a|e').share).toBeCloseTo(-0.5, 9);
    expect(r.otherGain).toBeCloseTo(0, 9);
  });

  it('a USD position includes the currency effect in EUR', () => {
    // Bought at 4,5 RON/USD and 5 RON/EUR (900 €); the USD rises to 5 RON/USD: same USD price, 1 000 €
    const d = data([{ id: 't1', date: '2025-01-02', type: 'buy', accountId: 'a', instrumentId: 'u', quantity: 10, price: 100, currency: 'USD' }],
      [{ instrumentId: 'u', date: '2025-06-30', price: 100 }]);
    const p = run(d, '2025-07-01').positions[0];
    expect(p.invested).toBeCloseTo(900, 9);
    expect(p.value).toBeCloseTo(1000, 9);
    expect(p.gain).toBeCloseTo(100, 9);
  });
});

describe('performance per account and in total', () => {
  it('cash-tracked account: deposits are the flows; cash interest is gain outside the positions', () => {
    const d = data([
      { id: 't1', date: '2024-01-01', type: 'deposit', accountId: 'a', amount: 2000, currency: 'EUR' },
      { id: 't2', date: '2024-01-02', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, currency: 'EUR' },
      { id: 't3', date: '2024-12-01', type: 'interest', accountId: 'a', amount: 20, currency: 'EUR' },
    ], [{ instrumentId: 'w', date: '2024-12-31', price: 110 }]);
    const r = run(d, '2025-01-01');
    const a = row(r.accounts, 'acc:a');
    expect(a.invested).toBe(2000);
    expect(a.value).toBeCloseTo(1100 + 1020, 9); // position + cash (2000 − 1000 + 20)
    expect(a.gain).toBeCloseTo(120, 9);
    expect(a.income).toBe(20);
    expect(row(r.positions, 'a|w').gain).toBeCloseTo(100, 9);
    expect(r.otherGain).toBeCloseTo(20, 9);
    expect(r.total.gain).toBeCloseTo(120, 9);
  });

  it('securities moved between accounts: each account gains its part, the total counts the outside money once', () => {
    const d = data([
      { id: 't1', date: '2024-01-01', type: 'buy', accountId: 'a', instrumentId: 'w', quantity: 10, price: 100, currency: 'EUR' },
      { id: 't2', date: '2024-06-01', type: 'transfer', accountId: 'a', toAccountId: 'b', instrumentId: 'w', quantity: 10, currency: 'EUR' },
    ], [{ instrumentId: 'w', date: '2024-06-01', price: 110 }, { instrumentId: 'w', date: '2025-01-01', price: 120 }]);
    const r = run(d, '2025-01-02');
    expect(row(r.accounts, 'acc:a').gain).toBeCloseTo(100, 9);
    expect(row(r.accounts, 'acc:b').gain).toBeCloseTo(100, 9);
    expect(row(r.accounts, 'acc:b').invested).toBeCloseTo(1100, 9);
    expect(r.total.invested).toBe(1000);
    expect(r.total.gain).toBeCloseTo(200, 9);
    expect(r.positions.map(p => p.gain).reduce((s, x) => s + x, 0)).toBeCloseTo(200, 9);
  });

  it('Pillar 2/3 accounts are left out', () => {
    const d = data([{ id: 't1', date: '2024-01-01', type: 'deposit', accountId: 'p3', amount: 500, currency: 'RON' }]);
    const r = run(d, '2025-01-01');
    expect(r.accounts).toEqual([]);
    expect(r.total.invested).toBe(0);
  });

  it('nothing yet: empty rows and no return', () => {
    const r = run(data([]), '2025-01-01');
    expect(r.positions).toEqual([]);
    expect(r.total.xirr).toBeNull();
    expect(headline(r.total).value).toBeNull();
  });
});

describe('benchmark line ("what if I had bought only X")', () => {
  const price = (rows: [string, number][]) => (date: string) => {
    let best: { date: string; eur: number } | null = null;
    for (const [d, eur] of rows) if (d <= date) best = { date: d, eur };
    return best;
  };

  it('the same flows buy units at the benchmark price', () => {
    const points = [{ date: '2023-12-31', eur: 0 }, { date: '2024-01-31', eur: 1000 }, { date: '2024-02-29', eur: 1100 }];
    const flows = [{ date: '2024-01-10', amount: 1000 }];
    const l = benchmarkLine(points, flows, price([['2023-12-29', 50], ['2024-01-10', 50], ['2024-01-31', 55], ['2024-02-29', 60]]));
    expect(l.values).toEqual([0, 1100, 1200]); // 20 units
    expect(l.start).toBe('2023-12-31');
    expect(l.seeded).toBe(false);
  });

  it('withdrawals sell units at the price of their day', () => {
    const points = [{ date: '2023-12-31', eur: 0 }, { date: '2024-01-31', eur: 1000 }, { date: '2024-02-29', eur: 500 }];
    const flows = [{ date: '2024-01-10', amount: 1000 }, { date: '2024-02-10', amount: -500 }];
    const l = benchmarkLine(points, flows, price([['2023-12-29', 100], ['2024-02-10', 125], ['2024-02-29', 125]]));
    // 10 units, then 500 / 125 = 4 sold → 6 × 125
    expect(l.values).toEqual([0, 1000, 750]);
  });

  it('prices that start late: the line starts there, from the portfolio value', () => {
    const points = [{ date: '2023-12-31', eur: 0 }, { date: '2024-01-31', eur: 1000 }, { date: '2024-02-29', eur: 1100 }, { date: '2024-03-31', eur: 1300 }];
    const flows = [{ date: '2024-01-10', amount: 1000 }, { date: '2024-03-05', amount: 100 }];
    const l = benchmarkLine(points, flows, price([['2024-02-20', 100], ['2024-03-05', 100], ['2024-03-29', 110]]));
    expect(l.values).toEqual([null, null, 1100, 1320]); // 11 + 1 units × 110
    expect(l.start).toBe('2024-02-29');
    expect(l.seeded).toBe(true);
  });

  it('withdrawing more than the benchmark holding floors it at zero', () => {
    const points = [{ date: '2023-12-31', eur: 0 }, { date: '2024-01-31', eur: 100 }];
    const flows = [{ date: '2024-01-02', amount: 100 }, { date: '2024-01-20', amount: -300 }];
    const l = benchmarkLine(points, flows, price([['2023-12-31', 10]]));
    expect(l.values).toEqual([0, 0]);
    expect(l.depleted).toBe(true);
  });

  it('priceEurOf converts the instrument price to EUR at the quote date', () => {
    const inst = { id: 'u', name: 'US', assetClass: 'equity' as const, region: 'us' as const, currency: 'USD' as const };
    const p = priceEurOf(inst, { fx, prices: manualPrices([{ instrumentId: 'u', date: '2025-07-01', price: 100 }]) })('2025-07-03');
    expect(p).toEqual({ date: '2025-07-01', eur: 100 });
  });
});
