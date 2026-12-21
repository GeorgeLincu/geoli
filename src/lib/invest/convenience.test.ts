// Quick search ranking, display currency, navigation split and the shared transaction rules. Invented data only.
import { describe, it, expect } from 'vitest';
import { fold, score, rank } from './search';
import { fromEur, fmtMoney, moneyFromEur, parseDisplayCurrency, otherCurrency } from './display-currency';
import { NAV_GROUPS, mainGroups, moreItems, allNavItems } from './nav';
import { checkTransaction, parseDecimal } from './tx-check';
import { resolveInstrument, instrumentLabel } from './quick-add';
import type { Instrument, Transaction } from './types';

describe('search', () => {
  it('folds case and Romanian diacritics (both forms)', () => {
    expect(fold('  Avere NETĂ ')).toBe('avere neta');
    expect(fold('Şcoală țară Ţ ș')).toBe('scoala tara t s');
  });

  it('ranks exact > prefix > word prefix > contains > keyword > letters in order', () => {
    const items = [
      { label: 'Rapoarte' },
      { label: 'Taxe', keywords: 'impozit cass' },
      { label: 'Avere netă' },
      { label: 'Scăderi' },
      { label: 'Plan' },
    ];
    expect(rank('plan', items).map(i => i.label)).toEqual(['Plan']);
    expect(rank('neta', items)[0].label).toBe('Avere netă');
    expect(rank('cass', items).map(i => i.label)).toEqual(['Taxe']);
    expect(rank('scd', items).map(i => i.label)).toEqual(['Scăderi']);
    expect(score('ra', { label: 'Rapoarte' })).toBeGreaterThan(score('ra', { label: 'Avere netă', keywords: 'rate' }));
  });

  it('multi-word queries need every word', () => {
    const items = [{ label: 'Avere netă' }, { label: 'Taxe', keywords: 'declaratia unica' }];
    expect(rank('avere neta', items).map(i => i.label)).toEqual(['Avere netă']);
    expect(rank('declaratia unica', items).map(i => i.label)).toEqual(['Taxe']);
    expect(rank('avere taxe', items)).toEqual([]);
  });

  it('empty query keeps the order; limit applies', () => {
    const items = [{ label: 'b' }, { label: 'a' }, { label: 'c' }];
    expect(rank('', items).map(i => i.label)).toEqual(['b', 'a', 'c']);
    expect(rank('', items, 2)).toHaveLength(2);
    expect(rank('zzz', items)).toEqual([]);
  });

  it('finds every invest page by its own label', () => {
    for (const item of allNavItems()) expect(rank(item.label, allNavItems())[0].key).toBe(item.key);
  });
});

describe('display currency', () => {
  it('parses unknown values as EUR', () => {
    expect(parseDisplayCurrency('RON')).toBe('RON');
    expect(parseDisplayCurrency(null)).toBe('EUR');
    expect(parseDisplayCurrency('USD')).toBe('EUR');
    expect(otherCurrency('EUR')).toBe('RON');
  });

  it('converts EUR with the BNR rate and refuses a missing rate', () => {
    expect(fromEur(100, 'EUR', null)).toBe(100);
    expect(fromEur(100, 'RON', 5)).toBe(500);
    expect(fromEur(100, 'RON', null)).toBeNull();
    expect(fromEur(100, 'RON', 0)).toBeNull();
    expect(fromEur(Number.NaN, 'EUR', 5)).toBeNull();
  });

  it('formats whole units with the sign and no "-0"', () => {
    expect(fmtMoney(12345.4, 'EUR')).toBe(`${new Intl.NumberFormat('ro-RO').format(12345)} €`);
    expect(fmtMoney(-61000, 'RON')).toBe(`−${new Intl.NumberFormat('ro-RO').format(61000)} lei`);
    expect(fmtMoney(-0.3, 'EUR')).toBe('0 €');
    expect(fmtMoney(null, 'EUR')).toBe('—');
    expect(moneyFromEur(10, 'RON', undefined)).toBe('—');
    expect(moneyFromEur(10, 'RON', 4.97)).toBe('50 lei');
  });
});

describe('navigation', () => {
  it('every page is either in the main navigation or under „Mai mult”, once', () => {
    const main = mainGroups().flatMap(g => g.items.map(i => i.key));
    const more = moreItems().map(i => i.key);
    expect(new Set([...main, ...more]).size).toBe(allNavItems().length);
    expect(main.some(k => more.includes(k))).toBe(false);
  });

  it('keeps the groups and moves the rarely used pages', () => {
    expect(mainGroups().map(g => g.label)).toEqual(['Acum', 'Ce am', 'Planuri', 'Analize']);
    expect(moreItems().map(i => i.label)).toEqual(expect.arrayContaining(['Jurnal', 'Costuri', 'Ce-ar fi dacă', 'Date și copii']));
    expect(NAV_GROUPS.map(g => g.label)).toContain('Date');
  });

  it('has unique keys and /vault/invest/ links', () => {
    const items = allNavItems();
    expect(new Set(items.map(i => i.key)).size).toBe(items.length);
    for (const i of items) expect(i.href.startsWith('/vault/invest/')).toBe(true);
  });
});

describe('checkTransaction', () => {
  const base: Transaction = { id: 't1', date: '2026-12-01', type: 'buy', accountId: 'a1', instrumentId: 'i1', quantity: 2, price: 100, currency: 'EUR' };

  it('accepts a complete buy and a dividend with an amount', () => {
    expect(checkTransaction(base)).toBeNull();
    expect(checkTransaction({ id: 't2', date: '2026-12-01', type: 'dividend', accountId: 'a1', amount: 5, currency: 'USD' })).toBeNull();
  });

  it('rejects missing fields with a Romanian message', () => {
    expect(checkTransaction({ ...base, date: '' })).toMatch(/data/);
    expect(checkTransaction({ ...base, accountId: '' })).toMatch(/contul/);
    expect(checkTransaction({ ...base, quantity: 0 })).toMatch(/cantitatea/);
    expect(checkTransaction({ ...base, instrumentId: undefined })).toMatch(/instrumentul/);
    expect(checkTransaction({ ...base, price: undefined })).toMatch(/prețul/);
    expect(checkTransaction({ ...base, type: 'fee', amount: undefined })).toBe('Completează suma.');
    expect(checkTransaction({ ...base, fees: -1 })).toMatch(/negativ/);
  });

  it('checks transfers', () => {
    const tr: Transaction = { id: 't3', date: '2026-12-01', type: 'transfer', accountId: 'a1', toAccountId: 'a1', amount: 10, currency: 'EUR' };
    expect(checkTransaction(tr)).toMatch(/destinație/);
    expect(checkTransaction({ ...tr, toAccountId: 'a2' })).toBeNull();
    expect(checkTransaction({ ...tr, toAccountId: 'a2', amount: undefined })).toMatch(/cantitatea/);
  });
});

describe('parseDecimal', () => {
  it('reads Romanian and plain decimals', () => {
    expect(parseDecimal('1.234,5')).toBe(1234.5);
    expect(parseDecimal('1 234,5')).toBe(1234.5);
    expect(parseDecimal('12.5')).toBe(12.5);
    expect(parseDecimal('')).toBeUndefined();
    expect(parseDecimal('abc')).toBeNaN();
  });
});

describe('resolveInstrument', () => {
  const inst = (id: string, ticker: string | undefined, name: string, isin?: string): Instrument =>
    ({ id, ticker, name, isin, assetClass: 'equity', region: 'global', currency: 'EUR' });
  const list = [
    inst('a', 'VWCE', 'Fond test global acumulare', 'IE00TEST0001'),
    inst('b', 'VWRL', 'Fond test global distribuție'),
    inst('c', undefined, 'Titlu de stat test'),
  ];

  it('matches the suggestion text, the ticker, the ISIN and the name exactly', () => {
    expect(resolveInstrument('VWCE · Fond test global acumulare', list)).toMatchObject({ kind: 'one', instrument: { id: 'a' } });
    expect(resolveInstrument('vwrl', list)).toMatchObject({ kind: 'one', instrument: { id: 'b' } });
    expect(resolveInstrument('ie00test0001', list)).toMatchObject({ kind: 'one', instrument: { id: 'a' } });
    expect(resolveInstrument('titlu de stat test', list)).toMatchObject({ kind: 'one', instrument: { id: 'c' } });
  });

  it('accepts a unique partial match and refuses an ambiguous one', () => {
    expect(resolveInstrument('distrib', list)).toMatchObject({ kind: 'one', instrument: { id: 'b' } });
    expect(resolveInstrument('global', list)).toMatchObject({ kind: 'many', count: 2 });
    expect(resolveInstrument('zzz', list)).toEqual({ kind: 'none' });
    expect(resolveInstrument('  ', list)).toEqual({ kind: 'empty' });
    expect(instrumentLabel(list[2])).toBe('Titlu de stat test');
  });
});
