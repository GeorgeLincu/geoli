// Romanian government bonds (Tezaur / Fidelis / benchmark bonds listed on BVB): ticker hints and future cash flows.
// Pure functions; the Portofoliu page uses them in the „Titluri de stat” tab.
import type { Currency, InvestData, Instrument } from './types';
import type { Ledger } from './ledger';

export interface BondTickerHint {
  /** YYYY-MM of the maturity (the exact day is not in the ticker) */
  maturityMonth: string;
  /** Currency suggested by the suffix: …E = EUR, no suffix = RON */
  currency: Currency;
}

/**
 * Reads the maturity year/month and the currency from a Romanian government-bond ticker, e.g.
 * R3202AE → February 2032, EUR; R2802A → February 2028, RON. Only a suggestion: George confirms it.
 * Format: R + YY + MM + series letter + optional E (euro).
 */
export function parseRoBondTicker(ticker: string | undefined): BondTickerHint | null {
  const m = /^R(\d{2})(\d{2})[A-Z](E)?$/i.exec((ticker ?? '').trim());
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { maturityMonth: `20${m[1]}-${m[2]}`, currency: m[3] ? 'EUR' : 'RON' };
}

/** Instruments treated as government bonds: class „Titluri de stat”, or a ticker in the Romanian bond format. */
export const isGovBond = (i: Instrument) => i.assetClass === 'gov_bond' || parseRoBondTicker(i.ticker) !== null;

export interface BondFlow {
  date: string;
  instrumentId: string;
  accountId: string;
  currency: Currency;
  kind: 'coupon' | 'principal';
  amount: number;
  /** Units held (the amount is units × face value [× coupon / frequency]) */
  quantity: number;
}

const addMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};

/**
 * Future coupons and repayments of the bonds held today (from `from`, exclusive, to the maturity, inclusive).
 * Coupons are counted back from the maturity every 12 / frequency months (frequency from `calendar.bonds`, default 1),
 * amount = units × face value × coupon / frequency. Without a face value the average cost is used (same as the ladder).
 * Bonds without a maturity or without a coupon give only what is known.
 */
export function bondCashflows(data: InvestData, ledger: Ledger, from: string): BondFlow[] {
  const instruments = new Map(data.instruments.map(i => [i.id, i]));
  const freq = new Map((data.calendar?.bonds ?? []).map(b => [b.instrumentId, b.frequency]));
  const out: BondFlow[] = [];
  for (const p of ledger.positions) {
    const inst = instruments.get(p.instrumentId);
    if (!inst?.maturity || !(p.quantity > 0) || inst.maturity <= from) continue;
    const nominal = inst.faceValue !== undefined ? p.quantity * inst.faceValue : p.cost;
    if (inst.coupon !== undefined && inst.coupon > 0) {
      const f = freq.get(inst.id) ?? 1;
      const step = 12 / f;
      for (let k = 0; k < 12 * 100; k += step) {
        const d = addMonths(inst.maturity, -k);
        if (d <= from) break;
        out.push({ date: d, instrumentId: inst.id, accountId: p.accountId, currency: inst.currency, kind: 'coupon', amount: (nominal * inst.coupon) / f, quantity: p.quantity });
      }
    }
    out.push({ date: inst.maturity, instrumentId: inst.id, accountId: p.accountId, currency: inst.currency, kind: 'principal', amount: nominal, quantity: p.quantity });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.instrumentId.localeCompare(b.instrumentId));
}

export interface BondYear {
  year: number;
  coupons: Partial<Record<Currency, number>>;
  principal: Partial<Record<Currency, number>>;
}

/** Totals per calendar year and currency. */
export function flowsByYear(flows: readonly BondFlow[]): BondYear[] {
  const by = new Map<number, BondYear>();
  for (const f of flows) {
    const y = Number(f.date.slice(0, 4));
    const row = by.get(y) ?? { year: y, coupons: {}, principal: {} };
    const bucket = f.kind === 'coupon' ? row.coupons : row.principal;
    bucket[f.currency] = (bucket[f.currency] ?? 0) + f.amount;
    by.set(y, row);
  }
  return [...by.values()].sort((a, b) => a.year - b.year);
}

/** Bulk change: sets the currency of the given transactions. Returns how many changed. */
export function setTransactionsCurrency(data: InvestData, ids: ReadonlySet<string>, currency: Currency): number {
  let n = 0;
  for (const t of data.transactions) if (ids.has(t.id) && t.currency !== currency) { t.currency = currency; n++; }
  return n;
}
