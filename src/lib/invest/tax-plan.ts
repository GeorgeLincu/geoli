// Year-end tax planning ("Anul acesta" on the Taxe page, wave 1 item 2).
//
// For the current income year, so far: the estimated Declarația Unică with the current rules, realized income by
// category, the CASS tier reached and the distance to the next threshold, losses carried in, and the unrealized
// losses at foreign brokers that would offset gains if they were realized. Numbers only, informative: nothing here
// suggests what to do. Every figure is tied to the tax parameters it depends on, so the page can mark the ones that
// rest on values George hasn't confirmed yet.
//
// Pure: the caller passes the year's TaxYearResult (see taxResults in report.ts) and the market sources.
import type { Account, Currency, InvestData, Instrument, TaxRuleSet, TaxRules } from './types';
import { computeLedger, type Ledger } from './ledger';
import type { FxSource } from './fx';
import type { PriceSource } from './prices';
import type { FxYear } from './market';
import { taxResults } from './report';
import {
  pv, flag, unconfirmedParams, estimateSales, isGovInterest, ledgerFx, duDeadline, annualAverages, FX_AVG,
  type CassResult, type TaxYearResult, type LossBucket, type AnnualAverage,
} from './tax-ro';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ─── Which parameters each figure depends on ───

export type PlanSection = 'foreign' | 'ro' | 'dividends' | 'interest' | 'cass' | 'losses' | 'unrealized';

/** Parameters behind each section of the tab (the calculation keys only; informative keys are left out). */
export const SECTION_PARAMS: Record<PlanSection, readonly string[]> = {
  foreign: ['cg.foreign.rate', 'fx.gains', 'fx.prevDay', 'cg.govExempt'],
  ro: ['cg.ro.rateLong', 'cg.ro.rateShort', 'cg.ro.holdDays', 'fx.gains', 'fx.prevDay'],
  dividends: ['div.rate', 'div.foreignCredit', 'fx.income', 'fx.prevDay'],
  interest: ['int.rate', 'int.govExempt', 'fx.income', 'fx.prevDay'],
  cass: ['cass.rate', 'cass.minWage', 'cass.t1', 'cass.t2', 'cass.t3', 'cass.t4', 'cass.countRoGains',
    'cass.countExemptInterest', 'cass.netOfWithheld', 'cass.lossReducesBase'],
  losses: ['loss.carryYears', 'loss.offsetShare'],
  unrealized: ['cg.foreign.rate', 'fx.gains', 'fx.prevDay', 'cg.govExempt', 'loss.carryYears', 'loss.offsetShare'],
};

/** Unconfirmed parameters per section (only keys the rule set defines; missing keys are reported elsewhere). */
export function unconfirmedBySection(set: TaxRuleSet): Record<PlanSection, string[]> {
  const un = new Set(unconfirmedParams(set));
  const out = {} as Record<PlanSection, string[]>;
  for (const [s, keys] of Object.entries(SECTION_PARAMS) as [PlanSection, readonly string[]][]) out[s] = keys.filter(k => un.has(k));
  return out;
}

// ─── CASS headroom ───

export interface CassTierRow {
  tier: number;
  multiple: number;
  threshold: number;
  /** CASS due once the base reaches this threshold */
  due: number;
  reached: boolean;
}

export interface CassHeadroom {
  base: number;
  tier: number;
  due: number;
  tiers: CassTierRow[];
  /** Next threshold above the base, null at the top tier (or without thresholds) */
  nextThreshold: number | null;
  nextMultiple: number | null;
  /** Income still counted in the CASS base before the next threshold is reached (RON) */
  toNext: number | null;
  /** CASS due at the next tier, and the increase from today's tier */
  nextDue: number | null;
  extraCass: number | null;
}

export function cassHeadroom(set: TaxRuleSet, cass: CassResult): CassHeadroom {
  const rate = pv(set, 'cass.rate');
  const tiers = cass.thresholds.map((threshold, i) => ({
    tier: i + 1, multiple: cass.multiples[i], threshold, due: r2(rate * threshold), reached: cass.tier >= i + 1,
  }));
  const next = tiers[cass.tier];
  return {
    base: cass.base, tier: cass.tier, due: cass.due, tiers,
    nextThreshold: next?.threshold ?? null,
    nextMultiple: next?.multiple ?? null,
    toNext: next ? r2(next.threshold - cass.base) : null,
    nextDue: next?.due ?? null,
    extraCass: next ? r2(next.due - cass.due) : null,
  };
}

// ─── Unrealized gains and losses at foreign brokers ───

export interface UnrealizedRow {
  accountId: string;
  instrumentId: string;
  currency: Currency;
  quantity: number;
  price: number;
  priceDate: string;
  /** Market value in RON at the rate the tax return would use */
  valueRon: number;
  /** Tax cost (weighted average, fees included), RON */
  costRon: number;
  /** value − cost, RON (negative = loss) */
  gainRon: number;
  /** Effect of realizing this row alone, on top of what the year already holds (negative = less to pay) */
  taxDelta: number;
  cassDelta: number;
  /** Extra loss carried into later years if this row were realized */
  carryDelta: number;
}

export interface UnrealizedResult {
  rows: UnrealizedRow[];
  /** Positions left out: no price, or no exchange rate */
  missingPrice: string[];
  missingFx: string[];
  /** Positions left out because gains on them are exempt (government bonds, `cg.govExempt`) */
  exempt: number;
}

export interface UnrealizedInput {
  year: number;
  today: string;
  set: TaxRuleSet;
  data: Pick<InvestData, 'accounts' | 'instruments'>;
  /** Ledger up to today computed with ledgerFx(set, fx) */
  ledger: Ledger;
  prices: PriceSource;
  fx: FxSource;
  averages: Map<Currency, AnnualAverage>;
  /** The year's TaxYearResult (base for the marginal effect) */
  ty: Pick<TaxYearResult, 'aggregates' | 'carryIn'>;
}

/**
 * Open positions at foreign brokers (gains taxed via DU) valued today, with the gain or loss a sale would realize.
 * Uses the rule set's rate choice: the yearly average so far (`fx.gains` = average) or today's BNR rate.
 */
export function foreignUnrealized(input: UnrealizedInput): UnrealizedResult {
  const { set, ledger, prices, fx, averages, today, year, ty } = input;
  const accounts = new Map<string, Account>(input.data.accounts.map(a => [a.id, a]));
  const instruments = new Map<string, Instrument>(input.data.instruments.map(i => [i.id, i]));
  const txFx = ledgerFx(set, fx);
  const avg = pv(set, 'fx.gains') === FX_AVG;
  const out: UnrealizedResult = { rows: [], missingPrice: [], missingFx: [], exempt: 0 };
  for (const p of ledger.positions) {
    if (!(p.quantity > 1e-9)) continue;
    const acc = accounts.get(p.accountId);
    if (acc?.type !== 'foreign_broker') continue;
    const inst = instruments.get(p.instrumentId);
    if (flag(set, 'cg.govExempt') && isGovInterest(acc, inst)) { out.exempt++; continue; }
    const q = prices.price(p.instrumentId, today);
    if (!q) { out.missingPrice.push(p.instrumentId); continue; }
    const value = p.quantity * q.price;
    let valueRon: number | null, costRon: number | null;
    if (avg) {
      const a = p.currency === 'RON' ? 1 : averages.get(p.currency)?.rate ?? null;
      valueRon = a === null ? null : value * a;
      costRon = a === null ? null : p.cost * a;
    } else {
      const rate = p.currency === 'RON' ? 1 : txFx.rate(p.currency, today)?.ron ?? null;
      valueRon = rate === null ? null : value * rate;
      costRon = p.costRon;
    }
    if (valueRon === null || costRon === null) { out.missingFx.push(p.instrumentId); continue; }
    const gainRon = r2(valueRon - costRon);
    const est = estimateSales(set, [{ accountType: 'foreign_broker', gainRon }], { year, base: ty.aggregates, carryIn: ty.carryIn });
    out.rows.push({
      accountId: p.accountId, instrumentId: p.instrumentId, currency: p.currency, quantity: p.quantity,
      price: q.price, priceDate: q.date, valueRon: r2(valueRon), costRon: r2(costRon), gainRon,
      taxDelta: est.incomeTax, cassDelta: est.cassDelta,
      carryDelta: r2(carryTotal(est.after.gains.carryOut) - carryTotal(est.before.gains.carryOut)),
    });
  }
  out.rows.sort((a, b) => a.gainRon - b.gainRon);
  return out;
}

const carryTotal = (b: readonly LossBucket[]) => b.reduce((s, x) => s + x.amount, 0);

export interface LossOffset {
  /** Sum of the unrealized losses (positive, RON) */
  lossRon: number;
  count: number;
  /** Effect of realizing all of them together (negative = less to pay) */
  taxDelta: number;
  cassDelta: number;
  carryDelta: number;
  /** Foreign-broker net gain of the year that losses could still offset (after carried losses) */
  offsettable: number;
}

/** What realizing every unrealized loss at once would change this year (informative). */
export function lossOffset(set: TaxRuleSet, year: number, ty: Pick<TaxYearResult, 'aggregates' | 'carryIn' | 'result'>, rows: readonly UnrealizedRow[]): LossOffset {
  const losses = rows.filter(r => r.gainRon < 0);
  const lossRon = r2(losses.reduce((s, r) => s - r.gainRon, 0));
  const est = estimateSales(set, losses.map(r => ({ accountType: 'foreign_broker' as const, gainRon: r.gainRon })),
    { year, base: ty.aggregates, carryIn: ty.carryIn });
  return {
    lossRon, count: losses.length, taxDelta: losses.length ? est.incomeTax : 0, cassDelta: losses.length ? est.cassDelta : 0,
    carryDelta: losses.length ? r2(carryTotal(est.after.gains.carryOut) - carryTotal(est.before.gains.carryOut)) : 0,
    offsettable: ty.result.gains.taxable,
  };
}

// ─── The whole year ───

export interface YearCategories {
  foreign: { gains: number; losses: number; net: number; lossUsed: number; taxable: number; tax: number };
  ro: { net: number; withheld: number; estimatedWithholding: boolean };
  dividends: { roGross: number; roWithheld: number; foreignGross: number; foreignDue: number; credit: number; toPay: number };
  interest: { roGross: number; roWithheld: number; foreignGross: number; foreignDue: number; credit: number; toPay: number; exempt: number };
}

export interface TaxPlan {
  year: number;
  asOf: string;
  set: TaxRuleSet;
  exactRules: boolean;
  categories: YearCategories;
  /** Estimated Declarația Unică for the year so far */
  du: { incomeTax: number; cass: number; payable: number; withheld: number; deadline: string };
  cass: CassHeadroom;
  /** Losses from earlier years still usable this year, and how much of them is already used */
  carryIn: LossBucket[];
  lossAvailable: number;
  lossUsed: number;
  unconfirmed: Record<PlanSection, string[]>;
  missing: string[];
  warnings: string[];
}

export function buildTaxPlan(ty: TaxYearResult, asOf: string): TaxPlan {
  const res = ty.result;
  const foreignSales = ty.sales.filter(s => s.category === 'foreign' && !s.exempt && s.gainRon !== null);
  const roSales = ty.sales.filter(s => s.category === 'ro' && !s.exempt && s.gainRon !== null);
  const incomeTax = r2(res.payable - res.cass.due);
  return {
    year: ty.year, asOf, set: ty.set, exactRules: ty.exactRules,
    categories: {
      foreign: {
        gains: r2(foreignSales.filter(s => s.gainRon! > 0).reduce((a, s) => a + s.gainRon!, 0)),
        losses: r2(foreignSales.filter(s => s.gainRon! < 0).reduce((a, s) => a + s.gainRon!, 0)),
        net: res.gains.foreignNet, lossUsed: res.gains.lossUsed, taxable: res.gains.taxable, tax: res.gains.tax,
      },
      ro: { net: res.gains.roNet, withheld: res.gains.roWithheld, estimatedWithholding: roSales.some(s => s.withholdingEstimated) },
      dividends: { ...res.dividends },
      interest: {
        roGross: res.interest.roGross, roWithheld: res.interest.roWithheld, foreignGross: res.interest.foreignGross,
        foreignDue: res.interest.foreignDue, credit: res.interest.credit, toPay: res.interest.toPay, exempt: res.interest.exempt,
      },
    },
    du: { incomeTax, cass: res.cass.due, payable: res.payable, withheld: res.withheld, deadline: duDeadline(ty.set, ty.year) },
    cass: cassHeadroom(ty.set, res.cass),
    carryIn: ty.carryIn.filter(b => b.amount > 0 && b.expiresAfter >= ty.year && b.year < ty.year),
    lossAvailable: res.gains.lossAvailable,
    lossUsed: res.gains.lossUsed,
    unconfirmed: unconfirmedBySection(ty.set),
    missing: ty.missing,
    warnings: ty.warnings,
  };
}

// ─── Dashboard card ───

/** Default distance to the next CASS threshold that shows the card outside November–December (RON). */
export const DEFAULT_CASS_ALERT_RON = 5000;

export interface CardVisibility { show: boolean; season: boolean; nearThreshold: boolean }

/**
 * The year-end card is shown in November and December, and whenever the CASS base is within `alertRon` of the next
 * threshold (`alertRon` ≤ 0 turns the second trigger off).
 */
export function yearEndCardVisibility(today: string, cass: Pick<CassHeadroom, 'toNext'> | null, alertRon = DEFAULT_CASS_ALERT_RON): CardVisibility {
  const month = Number(today.slice(5, 7));
  const season = month >= 11;
  const nearThreshold = !!cass && cass.toNext !== null && alertRon > 0 && cass.toNext <= alertRon;
  return { show: season || nearThreshold, season, nearThreshold };
}

// ─── Everything for one page/card ───

export interface YearPlanInput {
  data: InvestData;
  rules: TaxRules | null;
  fxDocs: readonly FxYear[];
  fx: FxSource;
  prices: PriceSource;
  today: string;
}

export interface YearPlan { plan: TaxPlan; unrealized: UnrealizedResult; offset: LossOffset }

/** The current year's plan (year of `today`), or null when there are no tax rules. */
export function yearPlan({ data, rules, fxDocs, fx, prices, today }: YearPlanInput): YearPlan | null {
  const year = Number(today.slice(0, 4));
  const ty = taxResults(data, rules, fxDocs, fx, year).get(year);
  if (!ty) return null;
  const ledger = computeLedger(data, ledgerFx(ty.set, fx), today);
  const unrealized = foreignUnrealized({
    year, today, set: ty.set, data, ledger, prices, fx, averages: annualAverages(fxDocs, year, ty.set), ty,
  });
  return { plan: buildTaxPlan(ty, today), unrealized, offset: lossOffset(ty.set, year, ty, unrealized.rows) };
}
