import { describe, it, expect } from 'vitest';
import {
  cassHeadroom, foreignUnrealized, lossOffset, buildTaxPlan, yearEndCardVisibility, unconfirmedBySection, yearPlan,
  DEFAULT_CASS_ALERT_RON, SECTION_PARAMS,
} from './tax-plan';
import { validateDoc } from './validate';
import { computeTax, emptyAggregates, ledgerFx, FX_AVG, FX_TX, type AnnualAverage } from './tax-ro';
import { computeLedger } from './ledger';
import { manualFx } from './fx';
import { manualPrices } from './prices';
import { taxResults } from './report';
import { emptyData, type Currency, type InvestData, type TaxRuleSet, type Transaction } from './types';

// Invented rule values that keep the arithmetic easy. NOT the Romanian rules.
// min wage 4 000 → CASS thresholds 24 000 / 48 000 / 96 000 RON; CASS = 10% of the threshold reached.
const set = (over: Record<string, number> = {}, year = 2026): TaxRuleSet => ({
  year, confirmed: false,
  params: Object.fromEntries(Object.entries({
    'cg.foreign.rate': 0.1, 'cg.ro.rateLong': 0.01, 'cg.ro.rateShort': 0.03, 'cg.ro.holdDays': 365,
    'loss.carryYears': 7, 'loss.offsetShare': 1,
    'div.rate': 0.1, 'div.foreignCredit': 1,
    'int.rate': 0.1, 'int.govExempt': 1,
    'cass.rate': 0.1, 'cass.minWage': 4000, 'cass.t1': 6, 'cass.t2': 12, 'cass.t3': 24,
    'cass.countRoGains': 1, 'cass.countExemptInterest': 0, 'cass.lossReducesBase': 0, 'cass.netOfWithheld': 0,
    'fx.gains': FX_TX, 'fx.income': FX_TX, 'fx.prevDay': 0, 'du.month': 5, 'du.day': 25,
    ...over,
  }).map(([k, v]) => [k, { value: v }])),
});

const headroomAt = (base: number, s = set()) =>
  cassHeadroom(s, computeTax(s, 2026, { ...emptyAggregates(), foreignNetGainRon: base }).cass);

describe('CASS headroom — edge cases at each threshold', () => {
  it.each([
    // base, tier, toNext, nextThreshold, nextDue, extraCass
    [0, 0, 24_000, 24_000, 2_400, 2_400],
    [23_999.99, 0, 0.01, 24_000, 2_400, 2_400],
    [24_000, 1, 24_000, 48_000, 4_800, 2_400],
    [47_999, 1, 1, 48_000, 4_800, 2_400],
    [48_000, 2, 48_000, 96_000, 9_600, 4_800],
    [95_999.99, 2, 0.01, 96_000, 9_600, 4_800],
  ])('base %d → tier %d, %d lei to the next threshold', (base, tier, toNext, next, nextDue, extra) => {
    const h = headroomAt(base);
    expect(h.tier).toBe(tier);
    expect(h.toNext).toBeCloseTo(toNext, 2);
    expect(h.nextThreshold).toBe(next);
    expect(h.nextDue).toBe(nextDue);
    expect(h.extraCass).toBe(extra);
  });

  it('at and above the top threshold there is no next tier', () => {
    for (const base of [96_000, 250_000]) {
      const h = headroomAt(base);
      expect(h).toMatchObject({ tier: 3, due: 9_600, nextThreshold: null, toNext: null, nextDue: null, extraCass: null });
      expect(h.tiers.every(t => t.reached)).toBe(true);
    }
  });

  it('a fourth threshold, when defined, becomes the next tier', () => {
    const h = headroomAt(96_000, set({ 'cass.t4': 60 }));
    expect(h).toMatchObject({ tier: 3, nextThreshold: 240_000, nextMultiple: 60, toNext: 144_000, nextDue: 24_000, extraCass: 14_400 });
  });

  it('lists every tier with its cost and whether it is reached', () => {
    expect(headroomAt(30_000).tiers).toEqual([
      { tier: 1, multiple: 6, threshold: 24_000, due: 2_400, reached: true },
      { tier: 2, multiple: 12, threshold: 48_000, due: 4_800, reached: false },
      { tier: 3, multiple: 24, threshold: 96_000, due: 9_600, reached: false },
    ]);
  });
});

// ─── Worked example: 2026 so far, from the ledger ───

const fx = manualFx([
  { date: '2025-01-01', currency: 'EUR', ron: 5 },
  { date: '2026-01-01', currency: 'EUR', ron: 5 },
]);
let n = 0;
const tx = (p: Partial<Transaction> & Pick<Transaction, 'date' | 'type'>): Transaction => ({ id: `t${++n}`, accountId: 'ib', currency: 'EUR', ...p });

function makeData(): InvestData {
  const d = emptyData();
  d.accounts = [
    { id: 'ib', name: 'Foreign', type: 'foreign_broker', currency: 'EUR' },
    { id: 'ro', name: 'RO', type: 'ro_broker', currency: 'RON' },
    { id: 'gov', name: 'Tezaur', type: 'gov_bonds', currency: 'RON' },
  ];
  d.instruments = [
    { id: 'etf', name: 'ETF', assetClass: 'equity', region: 'global', currency: 'EUR' },
    { id: 'stk', name: 'Stock', assetClass: 'equity', region: 'europe', currency: 'EUR' },
    { id: 'bad', name: 'Fallen', assetClass: 'equity', region: 'europe', currency: 'EUR' },
    { id: 'nop', name: 'No price', assetClass: 'equity', region: 'europe', currency: 'EUR' },
    { id: 'gb', name: 'Gov bond (foreign broker)', assetClass: 'gov_bond', region: 'romania', currency: 'EUR' },
    { id: 'bvb', isin: 'RO0000000001', name: 'BVB share', assetClass: 'equity', region: 'romania', currency: 'RON' },
    { id: 'tez', name: 'Tezaur', assetClass: 'gov_bond', region: 'romania', currency: 'RON' },
  ];
  d.transactions = [
    // 2025: buy 10 stk @ 100 EUR (5 000 RON), sell @ 80 (4 000 RON) → loss 1 000 RON carried into 2026
    tx({ date: '2025-02-01', type: 'buy', instrumentId: 'stk', quantity: 10, price: 100 }),
    tx({ date: '2025-06-01', type: 'sell', instrumentId: 'stk', quantity: 10, price: 80 }),
    // 2026: buy 20 etf @ 100 (10 000 RON), sell 10 @ 150 (7 500 RON) → gain 2 500 RON
    tx({ date: '2026-01-10', type: 'buy', instrumentId: 'etf', quantity: 20, price: 100 }),
    tx({ date: '2026-03-01', type: 'sell', instrumentId: 'etf', quantity: 10, price: 150 }),
    // Still held: bad 10 @ 50 (2 500 RON), nop 1 @ 100, gb 5 @ 100
    tx({ date: '2026-02-01', type: 'buy', instrumentId: 'bad', quantity: 10, price: 50 }),
    tx({ date: '2026-02-01', type: 'buy', instrumentId: 'nop', quantity: 1, price: 100 }),
    tx({ date: '2026-02-01', type: 'buy', instrumentId: 'gb', quantity: 5, price: 100 }),
    // RO dividend 100 RON (10 withheld) and Tezaur interest 500 RON (exempt)
    tx({ date: '2026-05-01', type: 'dividend', accountId: 'ro', instrumentId: 'bvb', amount: 100, withheldTax: 10, currency: 'RON' }),
    tx({ date: '2026-07-01', type: 'interest', accountId: 'gov', instrumentId: 'tez', amount: 500, currency: 'RON' }),
  ];
  return d;
}

const TODAY = '2026-12-21';
const prices = (badPrice = 30) => manualPrices([
  { instrumentId: 'etf', date: '2026-12-18', price: 160 },
  { instrumentId: 'bad', date: '2026-12-18', price: badPrice },
  { instrumentId: 'gb', date: '2026-12-18', price: 90 },
]);

function scenario(s = set(), badPrice = 30, averages = new Map<Currency, AnnualAverage>()) {
  const data = makeData();
  const rules = { version: 1 as const, years: [set({}, 2025), s] };
  const ty = taxResults(data, rules, [], fx, 2026).get(2026)!;
  const ledger = computeLedger(data, ledgerFx(s, fx), TODAY);
  const u = foreignUnrealized({ year: 2026, today: TODAY, set: s, data, ledger, prices: prices(badPrice), fx, averages, ty });
  return { data, ty, u, plan: buildTaxPlan(ty, TODAY) };
}

describe('year so far — worked example', () => {
  it('splits realized income by category and estimates the DU', () => {
    const { plan } = scenario();
    expect(plan.categories.foreign).toEqual({ gains: 2_500, losses: 0, net: 2_500, lossUsed: 1_000, taxable: 1_500, tax: 150 });
    expect(plan.categories.dividends).toMatchObject({ roGross: 100, roWithheld: 10, foreignGross: 0, toPay: 0 });
    expect(plan.categories.interest).toMatchObject({ exempt: 500, roGross: 0, foreignGross: 0 });
    // CASS base: foreign gain 2 500 (carried loss doesn't reduce it here) + RO dividend 100; exempt interest not counted
    expect(plan.cass).toMatchObject({ base: 2_600, tier: 0, due: 0, toNext: 21_400, nextDue: 2_400 });
    expect(plan.du).toEqual({ incomeTax: 150, cass: 0, payable: 150, withheld: 10, deadline: '2027-05-25' });
    expect(plan.carryIn).toEqual([{ year: 2025, amount: 1_000, expiresAfter: 2032 }]);
    expect(plan).toMatchObject({ lossAvailable: 1_000, lossUsed: 1_000, exactRules: true });
  });

  it('values open foreign positions today and the effect of realizing each one', () => {
    const { u } = scenario();
    // Sorted by gain: bad −1 000 first, etf +3 000; nop has no price; gb (gov bond) is taxable unless cg.govExempt
    expect(u.rows.map(r => [r.instrumentId, r.gainRon])).toEqual([['bad', -1_000], ['gb', -250], ['etf', 3_000]]);
    expect(u.missingPrice).toEqual(['nop']);
    const bad = u.rows.find(r => r.instrumentId === 'bad')!;
    // Realizing bad: net 1 500, carried loss 1 000 still used → taxable 500 → tax 50 instead of 150
    expect(bad).toMatchObject({ valueRon: 1_500, costRon: 2_500, taxDelta: -100, cassDelta: 0, carryDelta: 0 });
    const etf = u.rows.find(r => r.instrumentId === 'etf')!;
    expect(etf.taxDelta).toBe(300);
  });

  it('a loss larger than this year\'s gain leaves part of the carried loss for later', () => {
    const { u } = scenario(set(), 10);
    const bad = u.rows.find(r => r.instrumentId === 'bad')!;
    // −2 000: net 500, carried loss used 500, taxable 0 → tax 0; 500 of the 2025 loss stays for later years
    expect(bad).toMatchObject({ gainRon: -2_000, taxDelta: -150, carryDelta: 500 });
  });

  it('sums every unrealized loss realized together', () => {
    const { u, ty } = scenario();
    const o = lossOffset(set(), 2026, ty, u.rows);
    // bad −1 000 + gb −250 → net 1 250, minus 1 000 carried → taxable 250 → tax 25
    expect(o).toMatchObject({ lossRon: 1_250, count: 2, taxDelta: -125, cassDelta: 0, carryDelta: 0, offsettable: 1_500 });
    expect(lossOffset(set(), 2026, ty, u.rows.filter(r => r.gainRon > 0))).toMatchObject({ lossRon: 0, count: 0, taxDelta: 0 });
  });

  it('skips government bonds when their gains are exempt', () => {
    const { u } = scenario(set({ 'cg.govExempt': 1 }));
    expect(u.rows.map(r => r.instrumentId)).not.toContain('gb');
    expect(u.exempt).toBe(1);
  });

  it('uses the yearly average rate when the rule set asks for it', () => {
    const avg = new Map<Currency, AnnualAverage>([['EUR', { currency: 'EUR', rate: 4, days: 10, source: 'manual' }]]);
    const { u } = scenario(set({ 'fx.gains': FX_AVG }), 30, avg);
    // bad: value 300 EUR, cost 500 EUR, both at 4 → −800 RON
    expect(u.rows.find(r => r.instrumentId === 'bad')).toMatchObject({ valueRon: 1_200, costRon: 2_000, gainRon: -800 });
    const none = scenario(set({ 'fx.gains': FX_AVG }), 30);
    expect(none.u.rows).toEqual([]);
    expect(none.u.missingFx).toContain('bad');
  });

  it('crossing a CASS threshold by realizing a gain shows up as cassDelta', () => {
    const data = makeData();
    data.transactions.push(tx({ date: '2026-02-01', type: 'buy', instrumentId: 'big', quantity: 100, price: 100 }));
    data.instruments.push({ id: 'big', name: 'Big', assetClass: 'equity', region: 'global', currency: 'EUR' });
    const s = set();
    const ty = taxResults(data, { version: 1, years: [set({}, 2025), s] }, [], fx, 2026).get(2026)!;
    const p = manualPrices([{ instrumentId: 'big', date: '2026-12-18', price: 145 }]);
    const u = foreignUnrealized({ year: 2026, today: TODAY, set: s, data, ledger: computeLedger(data, fx, TODAY), prices: p, fx, averages: new Map(), ty });
    // big: +22 500 RON → CASS base 2 600 + 22 500 = 25 100 ≥ 24 000 → tier 1, +2 400 CASS
    expect(u.rows.find(r => r.instrumentId === 'big')).toMatchObject({ gainRon: 22_500, taxDelta: 2_250, cassDelta: 2_400 });
  });
});

describe('yearPlan (page and card entry point)', () => {
  it('builds the current year from the documents, or null without rules', () => {
    const data = makeData();
    const rules = { version: 1 as const, years: [set({}, 2025), set()] };
    const y = yearPlan({ data, rules, fxDocs: [], fx, prices: prices(), today: TODAY })!;
    expect(y.plan.year).toBe(2026);
    expect(y.plan.du.payable).toBe(150);
    expect(y.offset).toMatchObject({ lossRon: 1_250, taxDelta: -125 });
    expect(yearPlan({ data, rules: null, fxDocs: [], fx, prices: prices(), today: TODAY })).toBeNull();
  });

  it('the alert distance is stored in tax-rules.json and validated', () => {
    expect(validateDoc('tax-rules', { version: 1, years: [], planning: { cassAlertRon: 3_000 } })).toEqual([]);
    expect(validateDoc('tax-rules', { version: 1, years: [], planning: { cassAlertRon: -1 } }).length).toBe(1);
  });
});

describe('unconfirmed parameters per section', () => {
  it('lists only the unconfirmed keys each section depends on', () => {
    const s = set();
    for (const k of SECTION_PARAMS.cass) if (s.params[k]) s.params[k].confirmed = true;
    const u = unconfirmedBySection(s);
    expect(u.cass).toEqual([]);
    expect(u.foreign).toEqual(['cg.foreign.rate', 'fx.gains', 'fx.prevDay']);
    s.confirmed = true;
    s.params['div.rate'].confirmed = false;
    expect(unconfirmedBySection(s).dividends).toEqual(['div.rate']);
    expect(unconfirmedBySection(s).foreign).toEqual([]);
  });
});

describe('dashboard card visibility', () => {
  const far = { toNext: 20_000 }, near = { toNext: 3_000 };
  it.each([
    ['2026-10-31', far, DEFAULT_CASS_ALERT_RON, false, false, false],
    ['2026-11-01', far, DEFAULT_CASS_ALERT_RON, true, true, false],
    ['2026-12-31', far, DEFAULT_CASS_ALERT_RON, true, true, false],
    ['2026-06-15', near, DEFAULT_CASS_ALERT_RON, true, false, true],
    ['2026-06-15', { toNext: 5_000 }, 5_000, true, false, true],
    ['2026-06-15', { toNext: 5_000.01 }, 5_000, false, false, false],
    ['2026-06-15', near, 0, false, false, false],
    ['2026-06-15', { toNext: null }, DEFAULT_CASS_ALERT_RON, false, false, false],
    ['2026-12-01', null, DEFAULT_CASS_ALERT_RON, true, true, false],
  ] as const)('%s, %o, alert %d → show %s', (today, cass, alert, show, season, nearT) => {
    expect(yearEndCardVisibility(today, cass, alert)).toEqual({ show, season, nearThreshold: nearT });
  });
});
