import { describe, it, expect } from 'vitest';
import { planPriceFetch, autoPriceable, GOV_BOND_NO_PRICE, NOT_HELD } from './price-jobs';
import { parsePriceSource, sourceFromYahooSymbol, parseYahooSearch, rankCandidates, type SourceCandidate } from './market';
import { computedChanged } from './snapshots';
import type { Instrument, Transaction, YearSnapshot } from './types';

// Invented instruments and transactions only.
const inst = (id: string, extra: Partial<Instrument> = {}): Instrument =>
  ({ id, name: id, assetClass: 'equity', region: 'global', currency: 'EUR', priceSource: `xetra:${id.toUpperCase()}`, ...extra });
const buy = (instrumentId: string, quantity = 1): Transaction => ({ id: `b-${instrumentId}`, date: '2025-01-02', type: 'buy', accountId: 'a', instrumentId, quantity, price: 10, currency: 'EUR' });

describe('planPriceFetch', () => {
  const instruments = [
    inst('bond', { ticker: 'R2901AE', assetClass: 'gov_bond', priceSource: 'bvb:R2901AE', faceValue: 100 }),
    inst('sold'),
    inst('bench'),
    inst('bad', { priceSource: 'xyz:FOO' }),
    inst('man', { priceSource: undefined }),
    ...['h1', 'h2', 'h3'].map(id => inst(id)),
  ];
  const txs = [buy('bond'), buy('h1'), buy('h2'), buy('h3'), buy('sold'), { ...buy('sold'), id: 's', type: 'sell' as const }];

  it('skips gov bonds, sold instruments and invalid sources; keeps the benchmark', () => {
    const p = planPriceFetch(instruments, txs, 'bench', 20);
    expect(p.fetch.map(i => i.id)).toEqual(['h1', 'h2', 'h3', 'bench']);
    const by = new Map(p.skipped.map(s => [s.id, s]));
    expect(by.get('bond')).toMatchObject({ ok: true, message: GOV_BOND_NO_PRICE });
    expect(by.get('sold')).toMatchObject({ ok: true, message: NOT_HELD });
    expect(by.get('bad')?.ok).toBe(false);
    expect(by.get('man')?.ok).toBe(false);
  });

  it('puts held instruments first when over the limit', () => {
    const p = planPriceFetch(instruments, txs, 'bench', 2);
    expect(p.fetch.map(i => i.id)).toEqual(['h1', 'h2']);
    expect(p.skipped.filter(s => /limita/.test(s.message)).map(s => s.id).sort()).toEqual(['bench', 'h3']);
  });

  it('autoPriceable excludes gov bonds', () => {
    expect(autoPriceable(instruments[0])).toBe(false);
    expect(autoPriceable(instruments[5])).toBe(true);
  });
});

describe('broker exchange names', () => {
  it('accepts IBKR codes and any case', () => {
    expect(parsePriceSource('AEB:EMIM')?.symbol).toBe('EMIM.AS');
    expect(parsePriceSource('IBIS2:VWCE')?.symbol).toBe('VWCE.DE');
    expect(parsePriceSource('LSEETF:CSPX')?.symbol).toBe('CSPX.L');
    expect(parsePriceSource('NASDAQ:NVDA')?.symbol).toBe('NVDA');
    expect(parsePriceSource('Xetra:IUSN')?.symbol).toBe('IUSN.DE');
    expect(parsePriceSource('nope:ABC')).toBeNull();
  });
});

describe('Găsește bursa', () => {
  it('maps Yahoo symbols back to sources', () => {
    expect(sourceFromYahooSymbol('EMIM.AS', 'AMS')).toBe('ams:EMIM');
    expect(sourceFromYahooSymbol('VWCE.DE', 'GER')).toBe('xetra:VWCE');
    expect(sourceFromYahooSymbol('NVDA', 'NMS')).toBe('us:NVDA');
    expect(sourceFromYahooSymbol('EMIMA.XD', 'DXE')).toBe('yahoo:EMIMA.XD');
    expect(sourceFromYahooSymbol('9237', 'JPX')).toBe('yahoo:9237');
    for (const s of ['ams:EMIM', 'us:NVDA', 'yahoo:EMIMA.XD']) expect(parsePriceSource(s)).not.toBeNull();
  });

  it('keeps ETFs and shares from the search answer', () => {
    const r = parseYahooSearch({ quotes: [
      { symbol: 'EMIM.AS', quoteType: 'ETF', exchange: 'AMS', exchDisp: 'Amsterdam', longname: 'Test EM ETF' },
      { symbol: '0P0001X.SW', quoteType: 'MUTUALFUND', exchange: 'EBS' },
      { symbol: 'bad symbol', quoteType: 'ETF' },
    ] });
    expect(r).toEqual([{ symbol: 'EMIM.AS', type: 'ETF', name: 'Test EM ETF', exchange: 'AMS', exchDisp: 'Amsterdam' }]);
    expect(parseYahooSearch(null)).toEqual([]);
  });

  it('ranks working listings in the instrument currency first', () => {
    const c = (source: string, ok: boolean, currency: string): SourceCandidate => ({ source, symbol: source.split(':')[1], name: '', place: '', ok, currency });
    const r = rankCandidates([c('lse:A', true, 'USD'), c('ams:A', false, 'EUR'), c('xetra:A', true, 'EUR')], 'EUR');
    expect(r.map(x => x.source)).toEqual(['xetra:A', 'lse:A', 'ams:A']);
    const t = rankCandidates([c('us:NVDL', true, 'USD'), c('us:NVDA', true, 'USD')], 'USD', 'nvda');
    expect(t.map(x => x.source)).toEqual(['us:NVDA', 'us:NVDL']);
  });
});

describe('computedChanged', () => {
  const snap = { computed: { portfolioEur: 1000, netWorthEur: 1500 } } as unknown as YearSnapshot;
  it('is true only when the fresh values differ by more than the tolerance', () => {
    expect(computedChanged(snap, { eur: 1000.4 }, { netEur: 1500 })).toBe(false);
    expect(computedChanged(snap, { eur: 800 }, { netEur: 1300 })).toBe(true);
  });
});
