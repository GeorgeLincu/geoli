// Instrument picker of the quick-add form: one text field (with a <datalist>) that accepts the ticker, the ISIN,
// the name or the full „TICKER · Name” suggestion. Only an unambiguous match is used — never a guess.
import type { Instrument } from './types';
import { fold, rank } from './search';

export const instrumentLabel = (i: Pick<Instrument, 'ticker' | 'name'>) => (i.ticker ? `${i.ticker} · ${i.name}` : i.name);

export type InstrumentMatch =
  | { kind: 'empty' }
  | { kind: 'one'; instrument: Instrument }
  | { kind: 'many'; count: number; first: Instrument[] }
  | { kind: 'none' };

export function resolveInstrument(text: string, instruments: readonly Instrument[]): InstrumentMatch {
  const q = fold(text);
  if (!q) return { kind: 'empty' };
  const exact = instruments.filter(i =>
    fold(instrumentLabel(i)) === q || fold(i.name) === q || (i.ticker && fold(i.ticker) === q) || (i.isin && fold(i.isin) === q));
  if (exact.length === 1) return { kind: 'one', instrument: exact[0] };
  const found = exact.length > 1 ? exact : rank(text, instruments.map(i => ({ ...i, label: instrumentLabel(i), keywords: i.isin })));
  if (found.length === 1) return { kind: 'one', instrument: instruments.find(i => i.id === found[0].id)! };
  if (!found.length) return { kind: 'none' };
  return { kind: 'many', count: found.length, first: found.slice(0, 3).map(f => instruments.find(i => i.id === f.id)!) };
}
