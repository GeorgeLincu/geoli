// Field rules for one transaction, shared by Portofoliu → Tranzacții and the quick-add form („+ Tranzacție”).
// The schema itself (types, ids, references) is checked afterwards by validateDoc('data', …) before saving.
import type { Transaction, TxType } from './types';

/** Types whose amount is a single sum (no quantity × price). */
export const AMOUNT_TYPES: readonly TxType[] = ['dividend', 'interest', 'fee', 'deposit', 'withdrawal'];

/** First problem in Romanian, or null when the transaction can be saved. */
export function checkTransaction(t: Transaction): string | null {
  if (!t.date || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return 'Completează data.';
  if (!t.accountId) return 'Alege contul.';
  if ((t.type === 'buy' || t.type === 'sell') && (!t.instrumentId || !(t.quantity! > 0) || t.price === undefined || t.price < 0)) {
    return 'Pentru cumpărare/vânzare alege instrumentul și completează cantitatea și prețul.';
  }
  if (AMOUNT_TYPES.includes(t.type) && !(t.amount! > 0)) return 'Completează suma.';
  if (t.type === 'transfer') {
    if (!t.toAccountId || t.toAccountId === t.accountId) return 'Alege un cont destinație diferit.';
    if (t.instrumentId ? !(t.quantity! > 0) : !(t.amount! > 0)) return 'Completează cantitatea (titluri) sau suma (cash).';
  }
  if (t.fees !== undefined && !(t.fees >= 0)) return 'Comisionul nu poate fi negativ.';
  return null;
}

/** Parses "1.234,5", "1234.5", "1 234,5" → number (same rule as the Portofoliu forms). Empty → undefined. Invalid → NaN. */
export function parseDecimal(s: unknown): number | undefined {
  const t = String(s ?? '').trim().replace(/\s/g, '');
  if (!t) return undefined;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}
