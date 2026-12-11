// Gains per year for the „Câștiguri & venituri” tab: realized (sold), unrealized (still held) and income.
import type { InvestData, Currency } from './types';
import type { FxSource } from './fx';
import type { PriceSource } from './prices';
import { computeLedger, yearTotals } from './ledger';
import { valuePortfolio } from './portfolio';
import { isGovInterest } from './tax-ro';

/** Unrealized gain (value − cost) of the positions held on `date`, in EUR; bonds at face value count, cost-valued ones are 0. */
export function unrealizedEurAt(data: InvestData, fx: FxSource, prices: PriceSource, date: string): { eur: number; missingFx: number } {
  const ledger = computeLedger(data, fx, date);
  const v = valuePortfolio(data, ledger, prices, fx, date);
  const eurRate = fx.rate('EUR', date);
  let eur = 0, missingFx = 0;
  for (const h of v.holdings) {
    if (h.unrealized === undefined || (h.basis !== 'market' && h.basis !== 'face')) continue;
    const r = fx.rate(h.currency as Currency, date);
    if (!r || !eurRate) { missingFx++; continue; }
    eur += (h.unrealized * r.ron) / eurRate.ron;
  }
  return { eur, missingFx };
}

export interface GainsYear {
  year: number;
  realizedRon: number;
  /** Unrealized gain at the end of the year (today for the current year), EUR */
  unrealizedEndEur: number;
  /** Change of the unrealized gain during the year, EUR (end − start) */
  unrealizedChangeEur: number;
  dividendsNetRon: number;
  interestRon: number;
  /** Interest on government bonds (Tezaur, Fidelis): not taxed */
  interestExemptRon: number;
  missing: number;
}

export function gainsByYear(data: InvestData, fx: FxSource, prices: PriceSource, today: string): GainsYear[] {
  const years = [...new Set(data.transactions.map(t => Number(t.date.slice(0, 4))))].sort((a, b) => a - b);
  if (!years.length) return [];
  const thisYear = Number(today.slice(0, 4));
  if (years[years.length - 1] < thisYear) years.push(thisYear);
  const all = computeLedger(data, fx);
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  const instruments = new Map(data.instruments.map(i => [i.id, i]));
  const out: GainsYear[] = [];
  let prevEnd = unrealizedEurAt(data, fx, prices, `${years[0] - 1}-12-31`).eur;
  for (let y = years[0]; y <= thisYear; y++) {
    const end = y === thisYear ? today : `${y}-12-31`;
    const u = unrealizedEurAt(data, fx, prices, end);
    const t = yearTotals(all, y);
    let exempt = 0;
    for (const r of all.income) {
      if (!r.date.startsWith(`${y}-`) || r.type !== 'interest' || r.grossRon === null) continue;
      if (isGovInterest(accounts.get(r.accountId), r.instrumentId ? instruments.get(r.instrumentId) : undefined)) exempt += r.grossRon;
    }
    out.push({
      year: y, realizedRon: t.netGainRon, unrealizedEndEur: u.eur, unrealizedChangeEur: u.eur - prevEnd,
      dividendsNetRon: t.divRon - t.divTaxRon, interestRon: t.intRon, interestExemptRon: exempt, missing: t.missing + u.missingFx,
    });
    prevEnd = u.eur;
  }
  return out.reverse();
}
