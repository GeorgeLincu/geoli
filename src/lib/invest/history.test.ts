import { describe, it, expect } from 'vitest';
import { diffDocs, MAX_ITEMS } from './history';
import { emptyData, type InvestData, type Transaction } from './types';

// Invented test data only.
function base(): InvestData {
  return {
    ...emptyData(),
    settings: { baseCurrency: 'EUR', monthlyContribution: 500, inflation: 0.03 },
    accounts: [{ id: 'a1', name: 'Broker Test', type: 'foreign_broker', currency: 'EUR' }],
    instruments: [{ id: 'i1', ticker: 'TSTX', name: 'Test World ETF', assetClass: 'equity', region: 'global', currency: 'EUR' }],
    transactions: [
      { id: 't1', date: '2026-03-12', type: 'buy', accountId: 'a1', instrumentId: 'i1', quantity: 2, price: 100, currency: 'EUR' },
    ],
  };
}
const tx = (id: string, date: string): Transaction => ({ id, date, type: 'buy', accountId: 'a1', instrumentId: 'i1', quantity: 1, price: 90, currency: 'EUR' });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('diffDocs (data)', () => {
  it('identical documents → no change', () => {
    const d = diffDocs('data', base(), base());
    expect(d.empty).toBe(true);
    expect(d.summary).toBe('fără modificări de conținut');
  });

  it('reordering a list is not a change', () => {
    const a = base(); a.transactions.push(tx('t2', '2026-04-01'));
    const b = clone(a); b.transactions.reverse();
    expect(diffDocs('data', a, b).empty).toBe(true);
  });

  it('summarises added, changed and removed entities and settings', () => {
    const a = base();
    const b = clone(a);
    b.transactions.push(tx('t2', '2026-04-01'), tx('t3', '2026-05-02'), tx('t4', '2026-06-03'));
    b.transactions[0].quantity = 3;
    b.accounts.push({ id: 'a2', name: 'Cont Nou', type: 'cash', currency: 'RON' });
    b.settings.monthlyContribution = 600;
    const d = diffDocs('data', a, b);
    expect(d.summary).toBe('+3 tranzacții, 1 tranzacție modificată (TSTX 12.03), +1 cont (Cont Nou), setări plan schimbate');
    const txg = d.groups.find(g => g.key === 'transactions')!;
    expect([txg.added, txg.changed, txg.removed]).toEqual([3, 1, 0]);
    expect(txg.items.find(i => i.kind === 'changed')!.fields).toEqual([{ field: 'cantitate', before: '2', after: '3' }]);
    const set = d.groups.find(g => g.key === 'settings')!;
    expect(set.items[0].fields).toEqual([{ field: 'contribuție lunară', before: '500', after: '600' }]);
  });

  it('removed items use the gender of the noun; ids resolve to names', () => {
    const a = base(); a.transactions.push(tx('t2', '2026-04-01'));
    const b = clone(a); b.transactions = []; b.instruments[0].name = 'Renamed ETF';
    const d = diffDocs('data', a, b);
    expect(d.summary).toBe('2 tranzacții șterse (TSTX 12.03, TSTX 01.04), 1 instrument modificat (TSTX)');
  });

  it('account and instrument ids in fields are shown by name', () => {
    const a = base(); a.accounts.push({ id: 'a2', name: 'Al doilea', type: 'cash', currency: 'EUR' });
    const b = clone(a); b.transactions[0].accountId = 'a2';
    const f = diffDocs('data', a, b).groups[0].items[0].fields!;
    expect(f).toEqual([{ field: 'cont', before: 'Broker Test', after: 'Al doilea' }]);
  });

  it('nested collections (calendar, net worth, goals, leads) and their parent objects', () => {
    const a = base();
    const b = clone(a);
    b.calendar = { planned: [{ id: 'p1', date: '2026-07-01', label: 'Chirie test', amount: 100, currency: 'EUR' }] };
    b.netWorth = { assets: [], liabilities: [], monthlyExpenses: 2000 };
    b.goals = [{ id: 'g1', name: 'Obiectiv test', target: 1000, targetDate: '2030-01-01', priority: 'high', sources: [] } as never];
    const d = diffDocs('data', a, b);
    expect(d.summary).toBe('+1 încasare planificată (Chirie test 01.07.2026), +1 obiectiv (Obiectiv test), avere netă schimbată');
    // calendar holds only a collection → no separate "calendar schimbat"
    expect(d.groups.map(g => g.key)).toEqual(['calendar.planned', 'goals', 'netWorth']);
  });

  it('caps the items listed and long values', () => {
    const a = base();
    const b = clone(a);
    for (let i = 0; i < MAX_ITEMS + 5; i++) b.transactions.push(tx(`n${i}`, '2026-01-01'));
    b.transactions[0].note = 'x'.repeat(500);
    const d = diffDocs('data', a, b);
    const g = d.groups[0];
    expect(g.added).toBe(MAX_ITEMS + 5);
    expect(g.items).toHaveLength(MAX_ITEMS);
    expect(g.more).toBe(6);
    expect(d.summary.startsWith(`+${MAX_ITEMS + 5} tranzacții, 1 tranzacție modificată`)).toBe(true);
  });

  it('the oldest copy has nothing to compare with', () => {
    expect(diffDocs('data', null, base()).summary).toMatch(/cea mai veche/);
  });
});

describe('diffDocs (tax-rules, ips)', () => {
  it('tax years by year, planning as an object', () => {
    const a = { version: 1, years: [{ year: 2025, confirmed: false, params: { cass: { value: 10 } } }] };
    const b = { version: 1, years: [{ year: 2025, confirmed: true, params: { cass: { value: 10 } } }, { year: 2026, confirmed: false, params: {} }], planning: { cassAlertRon: 5000 } };
    const d = diffDocs('tax-rules', a, b);
    expect(d.summary).toBe('+1 an fiscal (anul 2026), 1 an fiscal modificat (anul 2025), planificare fiscală schimbată');
    expect(d.groups[0].items.find(i => i.kind === 'changed')!.fields).toEqual([{ field: 'confirmat', before: 'nu', after: 'da' }]);
  });

  it('ips versions by date, draft as an object', () => {
    const a = { version: 1, versions: [{ date: '2026-01-10', sections: { goal: 'A' } }] };
    const b = { version: 1, versions: [{ date: '2026-01-10', sections: { goal: 'A' } }, { date: '2026-06-01', sections: { goal: 'B' } }], draft: { savedAt: 'x', sections: {} } };
    expect(diffDocs('ips', a, b).summary).toBe('+1 versiune IPS (din 01.06.2026), ciornă IPS schimbată');
  });
});
