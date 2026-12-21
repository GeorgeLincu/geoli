// Return per position and per account (wave 2, item 6), plus the "what if I had bought only X" benchmark line.
// Pure functions on top of the ledger, the report scope and the return maths:
//   flows/scope   scopeAccounts, cashTrackedAccounts, portfolioAt (report.ts)
//   realised      computeLedger (ledger.ts)
//   XIRR          xirr (returns.ts)
//
// Everything is in EUR at the BNR rate of each transaction's date; the value today is the holding's EUR value on `asOf`.
// Pillar 2/3 accounts are left out (their values are entered by hand, with no contributions recorded).
//
// Position view (one account + one instrument), seen from George's pocket:
//   money in   = each buy (quantity × price + fees), securities transferred in (at their value that day)
//   money back = each sale (net of fees and tax withheld), each dividend/interest of the instrument (net),
//                securities transferred out (at their value that day)
//   gain       = value today + money back − money in
// Account view: the same flows the yearly reports use for the whole portfolio, but per account:
//   accounts with deposits/withdrawals ("cash tracked"): deposits, withdrawals and cash transfers in/out;
//   other accounts: buys, sales, dividends/interest and standalone fees;
//   both: securities moved to/from another account at their value that day.
// The whole portfolio = all accounts together (transfers between them cancel out).
import type { Instrument, InvestData, Transaction } from './types';
import { convert } from './fx';
import { computeLedger, sortTransactions, type Ledger } from './ledger';
import { cashTrackedAccounts, portfolioAt, portfolioFlows, scopeAccounts, type ValueSources } from './report';
import { daysBetween, xirr, type DatedFlow } from './returns';

/** One row of the return tables (a position, an account or the whole portfolio). EUR throughout. */
export interface PerfRow {
  key: string;
  accountId?: string;
  instrumentId?: string;
  /** Money put in (positive) */
  invested: number;
  /** Money that came back: sales, dividends/interest, withdrawals (positive) */
  returned: number;
  /** Value on `asOf` */
  value: number;
  /** value + returned − invested */
  gain: number;
  /** Realised gain of the sales (EUR at each sale date; average-cost method of the ledger) */
  realized: number;
  /** Dividends and interest received, net of tax withheld and fees */
  income: number;
  /** First flow (null = no flows) */
  first: string | null;
  end: string;
  /** Still held on `asOf` */
  open: boolean;
  /** Money-weighted return, annualised (XIRR) */
  xirr: number | null;
  /** Plain total return: gain / invested */
  simple: number | null;
  /** Days from the first flow to `end` */
  days: number;
  /** Share of the portfolio's total gain (positions only; null when the total is ~0) */
  share: number | null;
  /** Transactions skipped because a rate was missing */
  missingFx: number;
  /** Investor cash flows (− paid in, + received, last = value on `end`) — kept for the totals */
  cashflows: DatedFlow[];
}

/** The headline return of a row: XIRR (annualised) when held a year or more, else the plain total return. */
export function headline(r: Pick<PerfRow, 'xirr' | 'simple' | 'days'>): { value: number | null; annual: boolean } {
  if (r.days >= 365 && r.xirr !== null) return { value: r.xirr, annual: true };
  return { value: r.simple, annual: false };
}

export interface PerformanceResult {
  asOf: string;
  positions: PerfRow[];
  accounts: PerfRow[];
  total: PerfRow;
  /** Gain that belongs to no position: cash interest, standalone fees, FX on cash (total − Σ positions) */
  otherGain: number;
  missingFx: number;
}

const EPS = 1e-6;

interface Acc {
  invested: number; returned: number; realized: number; income: number;
  flows: DatedFlow[]; missing: number;
}
const newAcc = (): Acc => ({ invested: 0, returned: 0, realized: 0, income: 0, flows: [], missing: 0 });
/** Investor view: `amount` > 0 = money in (paid), < 0 = money back. */
function flow(a: Acc, date: string, amount: number | null) {
  if (amount === null) { a.missing++; return; }
  if (Math.abs(amount) < 1e-12) return;
  if (amount > 0) a.invested += amount; else a.returned -= amount;
  a.flows.push({ date, amount: -amount });
}

function finish(key: string, a: Acc, value: number, end: string, open: boolean, ids: { accountId?: string; instrumentId?: string }): PerfRow {
  const cashflows = [...a.flows];
  if (value > EPS) cashflows.push({ date: end, amount: value });
  cashflows.sort((x, y) => x.date.localeCompare(y.date));
  const first = a.flows.length ? a.flows.reduce((m, f) => (f.date < m ? f.date : m), a.flows[0].date) : null;
  const gain = value + a.returned - a.invested;
  const days = first ? Math.max(0, daysBetween(first, end)) : 0;
  return {
    key, ...ids, invested: a.invested, returned: a.returned, value, gain, realized: a.realized, income: a.income,
    first, end, open, xirr: xirr(cashflows), simple: a.invested > EPS ? gain / a.invested : null, days,
    share: null, missingFx: a.missing, cashflows,
  };
}

/**
 * Return per position (account + instrument, closed positions included), per account and for the whole portfolio,
 * from the first transaction to `asOf`.
 */
export function performance(data: InvestData, src: ValueSources, asOf: string): PerformanceResult {
  const { fx, prices } = src;
  const scope = scopeAccounts(data);
  const tracked = cashTrackedAccounts(data);
  const instruments = new Map<string, Instrument>(data.instruments.map(i => [i.id, i]));
  const eur = (n: number, t: Pick<Transaction, 'currency' | 'date'>) => convert(fx, n, t.currency, 'EUR', t.date);
  const txs = sortTransactions(data.transactions).filter(t => t.date <= asOf);

  // Value of securities moved between accounts, in EUR on the transfer date: market price, else the average cost.
  const ledgers = new Map<string, Ledger>();
  const ledgerAt = (d: string) => { let l = ledgers.get(d); if (!l) { l = computeLedger(data, fx, d); ledgers.set(d, l); } return l; };
  const transferValue = (t: Transaction, inst: Instrument): number | null => {
    const q = prices.price(inst.id, t.date);
    let unit = q?.price;
    if (unit === undefined) {
      const l = ledgerAt(t.date);
      const p = l.positions.find(x => x.accountId === t.toAccountId && x.instrumentId === inst.id)
        ?? l.positions.find(x => x.accountId === t.accountId && x.instrumentId === inst.id);
      unit = p?.avgCost;
    }
    if (unit === undefined) return null;
    return convert(fx, (t.quantity ?? 0) * unit, inst.currency, 'EUR', t.date);
  };

  const pos = new Map<string, Acc & { accountId: string; instrumentId: string }>();
  const posOf = (accountId: string, instrumentId: string) => {
    const k = `${accountId}|${instrumentId}`;
    let p = pos.get(k);
    if (!p) { p = { ...newAcc(), accountId, instrumentId }; pos.set(k, p); }
    return p;
  };
  const acc = new Map<string, Acc>();
  const accOf = (id: string) => { let a = acc.get(id); if (!a) { a = newAcc(); acc.set(id, a); } return a; };

  for (const t of txs) {
    const inst = t.instrumentId ? instruments.get(t.instrumentId) : undefined;
    const f = t.fees ?? 0;
    const inScope = scope.has(t.accountId);

    if (t.type === 'transfer') {
      const toIn = !!t.toAccountId && scope.has(t.toAccountId);
      if (inst && (t.quantity ?? 0) > 0) {
        const v = transferValue(t, inst);
        if (inScope) { flow(posOf(t.accountId, inst.id), t.date, v === null ? null : -v); flow(accOf(t.accountId), t.date, v === null ? null : -v); }
        if (toIn) { flow(posOf(t.toAccountId!, inst.id), t.date, v); flow(accOf(t.toAccountId!), t.date, v); }
        if (inScope && f && !tracked.has(t.accountId)) flow(accOf(t.accountId), t.date, eur(f, t));
      } else {
        const amt = t.amount ?? 0;
        const v = eur(amt, t);
        if (inScope) flow(accOf(t.accountId), t.date, v === null ? null : -v);
        if (toIn) flow(accOf(t.toAccountId!), t.date, v);
      }
      continue;
    }
    if (!inScope) continue;
    const a = accOf(t.accountId);
    const cashAcc = tracked.has(t.accountId);
    switch (t.type) {
      case 'deposit': { const v = eur(t.amount ?? 0, t); flow(a, t.date, v); break; }
      case 'withdrawal': { const v = eur(t.amount ?? 0, t); flow(a, t.date, v === null ? null : -v); break; }
      case 'buy': {
        if (!inst || !((t.quantity ?? 0) > 0) || t.price === undefined) break;
        const v = eur(t.quantity! * t.price + f, t);
        flow(posOf(t.accountId, inst.id), t.date, v);
        if (!cashAcc) flow(a, t.date, v);
        break;
      }
      case 'sell': {
        if (!inst || !((t.quantity ?? 0) > 0) || t.price === undefined) break;
        const v = eur(t.quantity! * t.price - f - (t.withheldTax ?? 0), t);
        flow(posOf(t.accountId, inst.id), t.date, v === null ? null : -v);
        if (!cashAcc) flow(a, t.date, v === null ? null : -v);
        break;
      }
      case 'dividend': case 'interest': {
        const v = eur((t.amount ?? 0) - (t.withheldTax ?? 0) - f, t);
        if (inst) {
          const p = posOf(t.accountId, inst.id);
          flow(p, t.date, v === null ? null : -v);
          if (v !== null) p.income += v;
        }
        if (v !== null) a.income += v;
        if (!cashAcc) flow(a, t.date, v === null ? null : -v);
        break;
      }
      case 'fee': {
        if (!cashAcc) flow(a, t.date, eur((t.amount ?? 0) + f, t));
        break;
      }
      default: break;
    }
  }

  // Realised gains (ledger in instrument currency → EUR at the sale date)
  const ledger = computeLedger(data, fx, asOf);
  for (const r of ledger.realized) {
    if (!scope.has(r.accountId)) continue;
    const v = convert(fx, r.gain, r.currency, 'EUR', r.date);
    const p = posOf(r.accountId, r.instrumentId);
    if (v === null) { p.missing++; continue; }
    p.realized += v;
    accOf(r.accountId).realized += v;
  }

  // Values on asOf
  const point = portfolioAt(data, src, asOf, tracked);
  const posValue = new Map<string, number>();
  const accValue = new Map<string, number>();
  let valueMissing = 0;
  for (const h of point.holdings) {
    if (h.valueEur === null) { valueMissing++; continue; }
    accValue.set(h.accountId, (accValue.get(h.accountId) ?? 0) + h.valueEur);
    if (h.kind === 'position' && h.instrumentId) posValue.set(`${h.accountId}|${h.instrumentId}`, h.valueEur);
  }
  const openKeys = new Set(ledger.positions.filter(p => scope.has(p.accountId)).map(p => `${p.accountId}|${p.instrumentId}`));
  for (const k of openKeys) if (!pos.has(k)) { const [a, i] = k.split('|'); posOf(a, i); }

  const positions = [...pos.entries()].map(([k, p]) => finish(k, p, posValue.get(k) ?? 0, asOf, openKeys.has(k), { accountId: p.accountId, instrumentId: p.instrumentId }));
  for (const id of accValue.keys()) accOf(id);
  const accounts = [...acc.entries()].filter(([id]) => scope.has(id)).map(([id, a]) => finish(`acc:${id}`, a, accValue.get(id) ?? 0, asOf, (accValue.get(id) ?? 0) > EPS, { accountId: id }));

  // Whole portfolio: the flows of the yearly reports (transfers between accounts are not flows)
  const all = newAcc();
  const pf = portfolioFlows(data, fx);
  for (const f of pf.flows) if (f.date <= asOf) flow(all, f.date, f.amount);
  all.missing = pf.missingFx.length;
  for (const r of accounts) { all.realized += r.realized; all.income += r.income; }
  const totalValue = accounts.reduce((s, r) => s + r.value, 0);
  const total = finish('total', all, totalValue, asOf, totalValue > EPS, {});

  const sumPositions = positions.reduce((s, r) => s + r.gain, 0);
  const base = total.gain;
  if (Math.abs(base) > 0.5) for (const r of positions) r.share = r.gain / base;

  positions.sort((x, y) => Number(y.open) - Number(x.open) || y.value - x.value || y.gain - x.gain);
  accounts.sort((x, y) => y.value - x.value);
  return {
    asOf, positions, accounts, total, otherGain: total.gain - sumPositions,
    missingFx: valueMissing + accounts.reduce((s, r) => s + r.missingFx, 0) + positions.reduce((s, r) => s + r.missingFx, 0),
  };
}

// ─── Benchmark: "what if I had bought only X" ───

export interface BenchPrice { date: string; eur: number }

/** EUR price of an instrument on (or the last one before) `date`, with the date of the quote. */
export function priceEurOf(inst: Instrument, src: ValueSources) {
  return (date: string): BenchPrice | null => {
    const q = src.prices.price(inst.id, date);
    if (!q) return null;
    const e = convert(src.fx, q.price, inst.currency, 'EUR', q.date);
    return e === null || !(e > 0) ? null : { date: q.date, eur: e };
  };
}

export interface BenchmarkLine {
  /** One value per point (null = before the benchmark's prices start) */
  values: (number | null)[];
  /** First point of the line (null = no usable price at all) */
  start: string | null;
  /** The line starts after the portfolio did: it is seeded with the portfolio's value at `start` */
  seeded: boolean;
  /** Withdrawals were larger than the benchmark holding at some point (units floored at 0) */
  depleted: boolean;
  /** Flows with no usable benchmark price (left out) */
  skipped: number;
}

/** A price is usable on `date` when the quote is at most this many days older (weekends, holidays). */
export const MAX_PRICE_LAG = 14;

/**
 * The same money flows invested in one instrument at its prices: each flow (portfolio view, + in / − out) buys or sells
 * units at the EUR price of its date; the line is units × price at each point. When the price history starts after
 * the first point, the line starts at the first point with a price and is seeded with the portfolio's value there.
 */
export function benchmarkLine(
  points: readonly { date: string; eur: number }[],
  flows: readonly DatedFlow[],
  priceEur: (date: string) => BenchPrice | null,
): BenchmarkLine {
  const usable = (d: string) => {
    const p = priceEur(d);
    return p && daysBetween(p.date, d) <= MAX_PRICE_LAG ? p : null;
  };
  const sorted = [...flows].sort((a, b) => a.date.localeCompare(b.date));
  const values: (number | null)[] = [];
  let units = 0, k = 0, start: string | null = null, seeded = false, depleted = false, skipped = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (start === null) {
      const px = usable(p.date);
      while (k < sorted.length && sorted[k].date <= p.date) k++;
      if (!px) { values.push(null); continue; }
      start = p.date;
      seeded = i > 0 && p.eur > EPS;
      units = p.eur > 0 ? p.eur / px.eur : 0;
      values.push(units * px.eur);
      continue;
    }
    while (k < sorted.length && sorted[k].date <= p.date) {
      const f = sorted[k++];
      const fp = priceEur(f.date);
      if (!fp) { skipped++; continue; }
      units += f.amount / fp.eur;
      if (units < 0) { units = 0; depleted = true; }
    }
    const px = priceEur(p.date);
    values.push(px ? units * px.eur : null);
  }
  return { values, start, seeded, depleted, skipped };
}
