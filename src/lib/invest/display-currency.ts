// The display currency chosen in the header (EUR or RON), saved per device. Stored data never changes:
// amounts are converted for display only, with the BNR rate each page already uses.

export type DisplayCurrency = 'EUR' | 'RON';
export const DISPLAY_CURRENCY_KEY = 'geoli-invest-currency';

export const parseDisplayCurrency = (v: unknown): DisplayCurrency => (v === 'RON' ? 'RON' : 'EUR');
export const otherCurrency = (c: DisplayCurrency): DisplayCurrency => (c === 'EUR' ? 'RON' : 'EUR');

/**
 * An amount in EUR shown in the display currency. `ronPerEur` is the BNR rate (lei for 1 €);
 * RON without a usable rate → null (the page shows „—”, never a wrong number).
 */
export function fromEur(eur: number, cur: DisplayCurrency, ronPerEur: number | null | undefined): number | null {
  if (!Number.isFinite(eur)) return null;
  if (cur === 'EUR') return eur;
  return ronPerEur && ronPerEur > 0 ? eur * ronPerEur : null;
}

const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });

/** Whole units with the currency sign: „12.345 €”, „−61.000 lei”; null/NaN → „—”. */
export function fmtMoney(n: number | null | undefined, cur: DisplayCurrency): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const r = Math.round(n);
  return `${r < 0 ? '−' : ''}${NF0.format(Math.abs(r))} ${cur === 'EUR' ? '€' : 'lei'}`;
}

/** Converts and formats an EUR amount in one go. */
export const moneyFromEur = (eur: number, cur: DisplayCurrency, ronPerEur: number | null | undefined) =>
  fmtMoney(fromEur(eur, cur, ronPerEur), cur);
