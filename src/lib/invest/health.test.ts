import { describe, it, expect } from 'vitest';
import { buildHealth, missedWeekdays, shortDate, type HealthInput } from './health';
import { emptyStatus, type MarketStatus } from './market';
import { emptyAlertState } from './alerts';
import type { Transaction } from './types';

// Invented test data only. 2026-03-11 is a Wednesday.
const NOW = '2026-03-11T12:00:00.000Z';

const tx = (id: string, instrumentId: string, type: 'buy' | 'sell', quantity: number): Transaction =>
  ({ id, date: '2025-01-10', type, accountId: 'a', instrumentId, quantity, price: 10, currency: 'EUR' }) as Transaction;

function market(over: Partial<MarketStatus> = {}): MarketStatus {
  return {
    ...emptyStatus(),
    lastRun: '2026-03-10T21:30:05.000Z', lastTrigger: 'cron', lastCronRun: '2026-03-10T21:30:05.000Z',
    fx: { ok: true, latestDate: '2026-03-10', checkedAt: '2026-03-10T21:30:05.000Z' },
    instruments: {
      eq: { symbol: 'AAA.DE', ok: true, lastDate: '2026-03-10', checkedAt: '2026-03-10T21:30:05.000Z' },
    },
    ...over,
  };
}

function input(over: Partial<HealthInput> = {}): HealthInput {
  return {
    now: NOW,
    market: market(),
    instruments: [
      { id: 'eq', name: 'Fond Alfa', priceSource: 'xetra:AAA', assetClass: 'equity' },
      { id: 'tz', name: 'Tezaur Test', assetClass: 'gov_bond', faceValue: 1 },
      { id: 'mn', name: 'Fond Manual', assetClass: 'equity' },
    ],
    transactions: [tx('1', 'eq', 'buy', 5), tx('2', 'tz', 'buy', 100), tx('3', 'mn', 'buy', 2)],
    latestPrices: { eq: '2026-03-10' },
    history: { version: 1, instruments: { eq: { symbol: 'AAA.DE', currency: 'EUR', fetchedAt: '2026-03-01T21:30:00Z', from: '2015-01-02', to: '2026-03-01', points: 500, ath: { date: '2025-12-01', close: 12 }, ok: true } } },
    alertsEnabled: true,
    alertState: { ...emptyAlertState(), lastRun: '2026-03-10T21:30:06.000Z', log: [{ at: '2026-03-09T21:30:00.000Z', kinds: ['drawdown'], subject: 'x', ok: true }] },
    monthlySettings: { version: 1, enabled: true, includeAmounts: false },
    monthlyState: { version: 1, lastSent: '2026-02', log: [{ at: '2026-03-02T17:45:00.000Z', month: '2026-02', ok: true }] },
    emailConfigured: true,
    ...over,
  };
}

describe('missedWeekdays', () => {
  it('counts weekdays after the last run; today only once both runs are past', () => {
    expect(missedWeekdays('2026-03-10', NOW)).toBe(0); // Wed noon: tonight's runs haven't happened yet
    expect(missedWeekdays('2026-03-10', '2026-03-11T22:30:00Z')).toBe(1);
    expect(missedWeekdays('2026-03-06', '2026-03-09T08:00:00Z')).toBe(0); // Fri → Mon morning: weekend skipped
    expect(missedWeekdays('2026-03-05', NOW)).toBe(3); // Fri, Mon, Tue
  });
});

describe('buildHealth', () => {
  it('everything fine → ok, with per-instrument kinds', () => {
    const r = buildHealth(input());
    expect(r.level).toBe('ok');
    expect(r.problems).toEqual([]);
    expect(r.summary).toBe('Totul merge. Ultima actualizare automată: 10.03.');
    expect(Object.fromEntries(r.instruments.map(i => [i.id, i.kind]))).toEqual({ eq: 'ok', tz: 'face', mn: 'manual' });
    expect(r.emails.map(e => e.kind)).toEqual(['alert', 'monthly']);
    expect(r.monthly.due).toBeNull();
  });

  it('cron silent for 3 weekdays → error with the Romanian message', () => {
    const last = '2026-03-05T21:30:00.000Z';
    const r = buildHealth(input({ market: market({ lastRun: last, lastCronRun: last }) }));
    expect(r.level).toBe('error');
    expect(r.problems[0].message).toBe('Actualizarea automată n-a rulat în ultimele 3 zile lucrătoare (ultima: 05.03).');
    expect(r.run.missedWeekdays).toBe(3);
  });

  it('one missed weekday is only a warning; a later manual run does not hide it', () => {
    const r = buildHealth(input({
      now: '2026-03-12T10:00:00Z',
      market: market({ lastRun: '2026-03-12T09:00:00Z', lastTrigger: 'manual', lastCronRun: '2026-03-10T21:30:00Z' }),
      latestPrices: { eq: '2026-03-11' },
    }));
    expect(r.level).toBe('warn');
    expect(r.problems.map(p => p.message)).toEqual(['Actualizarea automată n-a rulat în ultima zi lucrătoare (ultima: 10.03).']);
  });

  it('old status files without lastCronRun fall back to lastRun when it was the cron', () => {
    const r = buildHealth(input({ market: market({ lastCronRun: undefined }) }));
    expect(r.run.lastCronRun).toBe('2026-03-10T21:30:05.000Z');
    expect(r.level).toBe('ok');
  });

  it('never ran → warning that says what to expect', () => {
    const r = buildHealth(input({ market: null, latestPrices: {} }));
    expect(r.level).toBe('warn');
    expect(r.problems[0].message).toBe('Actualizarea automată n-a rulat încă.');
    expect(r.fx.ok).toBeNull();
    expect(r.instruments.find(i => i.id === 'eq')!.kind).toBe('pending');
  });

  it('stale and failing prices for held instruments; sold instruments are ignored', () => {
    const r = buildHealth(input({
      instruments: [
        { id: 'eq', name: 'Fond Alfa', priceSource: 'xetra:AAA', assetClass: 'equity' },
        { id: 'bt', name: 'Fond Beta', priceSource: 'xetra:BBB', assetClass: 'equity' },
        { id: 'old', name: 'Fond Vândut', priceSource: 'xetra:CCC', assetClass: 'equity' },
        { id: 'bad', name: 'Fond Greșit', priceSource: 'nicaieri:X', assetClass: 'equity' },
      ],
      transactions: [tx('1', 'eq', 'buy', 5), tx('2', 'bt', 'buy', 1), tx('3', 'old', 'buy', 1), tx('4', 'old', 'sell', 1), tx('5', 'bad', 'buy', 1)],
      market: market({
        instruments: {
          eq: { symbol: 'AAA.DE', ok: true, lastDate: '2026-03-02', checkedAt: '2026-03-10T21:30:05.000Z' },
          bt: { symbol: 'BBB.DE', ok: false, message: 'Yahoo: HTTP 404', checkedAt: '2026-03-10T21:30:05.000Z' },
          old: { symbol: 'CCC.DE', ok: false, message: 'Yahoo: HTTP 404', checkedAt: '2026-03-10T21:30:05.000Z' },
        },
      }),
      latestPrices: { eq: '2026-03-02' },
    }));
    expect(r.level).toBe('warn');
    const msgs = r.problems.map(p => p.message);
    expect(msgs).toContain('Prețurile nu s-au mai actualizat din 02.03 (Fond Alfa).');
    expect(msgs).toContain('Prețul pentru Fond Beta nu s-a putut lua: Yahoo: HTTP 404.');
    expect(msgs).toContain('Fond Greșit: Sursă de preț invalidă: „nicaieri:X”.');
    expect(msgs.some(m => m.includes('Vândut'))).toBe(false);
    expect(r.instruments.find(i => i.id === 'old')!.kind).toBe('error'); // still listed in the table
  });

  it('BNR failure and stale rate', () => {
    const r = buildHealth(input({ market: market({ fx: { ok: false, message: 'BNR: HTTP 503', latestDate: '2026-03-02', checkedAt: '2026-03-10T21:30:05.000Z' } }) }));
    const msgs = r.problems.map(p => p.message);
    expect(msgs).toContain('Cursul BNR nu s-a putut lua la ultima rulare: BNR: HTTP 503.');
    expect(msgs).toContain('Cursul BNR nu s-a mai actualizat din 02.03.');
    expect(r.fx).toMatchObject({ ok: false, message: 'BNR: HTTP 503' });
  });

  it('last e-mail failed → error; no subjects leak into the report', () => {
    const r = buildHealth(input({
      alertState: { ...emptyAlertState(), log: [
        { at: '2026-03-10T21:30:06.000Z', kinds: ['stale'], subject: 'Investiții: 1.234 EUR', ok: false, error: 'destination address not verified' },
      ] },
    }));
    expect(r.level).toBe('error');
    expect(r.summary).toBe('Ultimul e-mail a eșuat (10.03): destination address not verified.');
    expect(JSON.stringify(r)).not.toContain('1.234');
    expect(r.emails[0]).toEqual({ at: '2026-03-10T21:30:06.000Z', kind: 'alert', what: ['stale'], ok: false, error: 'destination address not verified' });
  });

  it('e-mails on but sending not configured → error', () => {
    const r = buildHealth(input({ emailConfigured: false }));
    expect(r.level).toBe('error');
    expect(r.problems[0].area).toBe('email');
  });

  it('monthly summary overdue after the 5th; failed history for a held instrument', () => {
    const r = buildHealth(input({
      monthlyState: { version: 1, lastSent: '2026-01', log: [] },
      history: { version: 1, instruments: { eq: { symbol: 'AAA.DE', currency: 'EUR', fetchedAt: '2026-03-01T00:00:00Z', from: '', to: '', points: 0, ath: { date: '', close: 0 }, ok: false, message: 'Yahoo: no data' } } },
    }));
    const msgs = r.problems.map(p => p.message);
    expect(msgs).toContain('Rezumatul lunar pentru 02.2026 nu s-a trimis încă.');
    expect(msgs).toContain('Istoricul lung lipsește pentru Fond Alfa.');
    expect(r.summary).toBe('Istoricul lung lipsește pentru Fond Alfa, și încă o problemă.');
  });

  it('test e-mails are labelled', () => {
    const r = buildHealth(input({
      alertState: { ...emptyAlertState(), log: [{ at: '2026-03-10T08:00:00Z', kinds: [], subject: 'test', ok: true, test: true }] },
      monthlyState: { version: 1, lastSent: '2026-02', log: [{ at: '2026-03-10T09:00:00Z', month: '2026-02', ok: true, message: 'test' }] },
    }));
    expect(r.emails.map(e => e.kind)).toEqual(['monthly-test', 'alert-test']);
  });

  it('shortDate', () => expect(shortDate('2026-12-12')).toBe('12.12'));
});
