// Invented data only.
import { describe, it, expect } from 'vitest';
import {
  goalTarget, goalCurrent, goalSourceOptions, sourceValues, sourceUsage, planGoalReturn, monthsUntil,
  goalValueAfter, goalRequiredMonthly, goalPath, goalStatus, sortGoals, nearestGoals,
} from './goals';
import { validateDoc } from './validate';
import { emptyData, type FinancialGoal, type NewBuildProject, type PropertyLead } from './types';
import type { NetWorthAt } from './networth';
import type { Valuation } from './portfolio';

const goal = (o: Partial<FinancialGoal> = {}): FinancialGoal => ({
  id: 'g1', name: 'Avans test', targetEur: 10_000, targetDate: '2027-12-21', priority: 'high', sources: [], createdAt: '2026-12-21', ...o,
});
const project: NewBuildProject = {
  id: 'p1', name: 'Bloc test', status: 'analiza', answers: {}, updatedAt: '2026-12-01',
  priceNoVatEur: 100_000, vatRate: 0.1, downTotal: 0.2, reservation: 0.02, preContract: 0.08,
};
const lead: PropertyLead = { id: 'l1', title: 'Apartament test', status: 'nou', createdAt: '2026-12-01', updatedAt: '2026-12-01', askingPriceEur: 100_000, negotiatedPriceEur: 90_000 };
const linked = { newBuilds: { projects: [project] }, propertyLeads: [lead] };

describe('goal target', () => {
  it('manual, new build (down payment / before handover) and lead', () => {
    expect(goalTarget(goal(), {}).amount).toBe(10_000);
    expect(goalTarget(goal({ targetEur: undefined }), {}).problem).toBeTruthy();
    // price with VAT 110 000: down 20% = 22 000, tranches 10% = 11 000
    expect(goalTarget(goal({ link: { kind: 'newBuild', id: 'p1', basis: 'down' } }), linked).amount).toBeCloseTo(22_000);
    expect(goalTarget(goal({ link: { kind: 'newBuild', id: 'p1', basis: 'beforeHandover' } }), linked).amount).toBeCloseTo(11_000);
    // negotiated price wins
    const l = goalTarget(goal({ link: { kind: 'lead', id: 'l1', pct: 0.15 } }), linked);
    expect(l.amount).toBeCloseTo(13_500);
    expect(l.linkName).toBe('Apartament test');
    expect(goalTarget(goal({ link: { kind: 'lead', id: 'gone', pct: 0.15 } }), linked).amount).toBeNull();
    expect(goalTarget(goal({ link: { kind: 'newBuild', id: 'p1', basis: 'down' } }), { newBuilds: { projects: [{ ...project, downTotal: undefined }] } }).amount).toBeNull();
  });
});

describe('sources', () => {
  const nw = {
    items: [
      { key: 'acc:a1', kind: 'portfolio', id: 'a1', name: 'Broker', category: 'investments', valueEur: 999 }, // ignored: accounts come from the valuation
      { key: 'asset:s1', kind: 'asset', id: 's1', name: 'Depozit', category: 'savings', valueEur: 3000 },
      { key: 'asset:s2', kind: 'asset', id: 's2', name: 'Fără curs', category: 'savings', valueEur: null },
      { key: 'debt:d1', kind: 'liability', id: 'd1', name: 'Credit', category: null, valueEur: 1000 },
    ],
  } as unknown as NetWorthAt;
  const valuation = { holdings: [
    { kind: 'position', accountId: 'a1', instrumentId: 'i1', valueEur: 3000 },
    { kind: 'position', accountId: 'a1', instrumentId: 'i1', valueEur: 1000 },
    { kind: 'cash', accountId: 'a1', valueEur: 4000 },
    { kind: 'cash', accountId: 'a2', valueEur: 2000 },
    { kind: 'cash', accountId: 'a2', valueEur: null }, // missing rate: left out, account still listed
    { kind: 'pension', accountId: 'p2', valueEur: 5000 },
  ] } as unknown as Valuation;
  const opts = goalSourceOptions({
    instruments: [{ id: 'i1', ticker: 'TST', name: 'Fond test', assetClass: 'equity', region: 'global', currency: 'EUR' }],
    accounts: [
      { id: 'a1', name: 'Broker', type: 'foreign_broker', currency: 'EUR' },
      { id: 'a2', name: 'Cont cash', type: 'cash', currency: 'EUR' },
      { id: 'p2', name: 'Pilon II', type: 'pillar2', currency: 'RON' },
      { id: 'old', name: 'Închis', type: 'ro_broker', currency: 'RON', closed: true },
    ],
  }, nw, valuation);
  const values = sourceValues(opts);

  it('lists portfolio (no pension), accounts, instruments and assets, not debts', () => {
    expect(values.get('portfolio')).toBe(10_000);
    expect(values.get('acc:a1')).toBe(8000);
    expect(values.has('acc:old')).toBe(false);
    expect(values.has('asset:s2')).toBe(false);
    expect(values.get('acc:p2')).toBe(5000);
    expect(values.get('inst:i1')).toBe(4000);
    expect(values.get('asset:s1')).toBe(3000);
    expect(values.has('debt:d1')).toBe(false);
    expect(opts.find(o => o.key === 'inst:i1')?.label).toBe('TST · Fond test');
  });

  it('sums shares and reports missing sources', () => {
    const c = goalCurrent({ sources: [{ key: 'acc:a2', share: 1 }, { key: 'asset:s1', share: 0.5 }, { key: 'acc:old', share: 1 }] }, values);
    expect(c.eur).toBe(3500);
    expect(c.missing).toEqual(['acc:old']);
  });

  it('finds sources assigned over 100% and portfolio overlap', () => {
    const u = sourceUsage([
      goal({ id: 'a', name: 'A', sources: [{ key: 'acc:a2', share: 0.7 }] }),
      goal({ id: 'b', name: 'B', sources: [{ key: 'acc:a2', share: 0.5 }, { key: 'portfolio', share: 0.1 }] }),
      goal({ id: 'c', name: 'C', done: true, sources: [{ key: 'acc:a2', share: 1 }] }),
    ]);
    expect(u.over.map(x => x.key)).toEqual(['acc:a2']);
    expect(u.over[0].goals).toEqual(['A', 'B']);
    expect(u.overlap).toBe(true);
    expect(sourceUsage([goal({ sources: [{ key: 'acc:a2', share: 1 }] })]).over).toEqual([]);
  });
});

describe('return', () => {
  it('uses the override, else the allocation, turned nominal', () => {
    const r = planGoalReturn({ baseCurrency: 'EUR', inflation: 0.02, projection: { returnOverride: 0.03 } }, []);
    expect(r.nominal).toBeCloseTo(1.03 * 1.02 - 1);
    expect(r.source).toBe('override');
    const a = planGoalReturn({ baseCurrency: 'EUR', inflation: 0.02, projection: { assumptions: { cash: { ret: 0.01, vol: 0 } } } },
      [{ id: 't', label: 'cash', assetClass: 'cash', weight: 1 }]);
    expect(a.real).toBeCloseTo(0.01);
    expect(a.source).toBe('allocation');
    expect(planGoalReturn({ baseCurrency: 'EUR' }, []).nominal).toBeNull();
  });
});

describe('monthly maths', () => {
  it('counts whole months', () => {
    expect(monthsUntil('2026-12-21', '2027-12-21')).toBe(12);
    expect(monthsUntil('2026-12-21', '2027-12-20')).toBe(11);
    expect(monthsUntil('2026-12-21', '2026-01-01')).toBe(0);
  });

  it('grows and solves for the monthly amount', () => {
    expect(goalValueAfter(1000, 100, 0, 12)).toBeCloseTo(2200);
    expect(goalRequiredMonthly(1000, 2200, 0, 12)).toBeCloseTo(100);
    const m = goalRequiredMonthly(5000, 20_000, 0.05, 24)!;
    expect(goalValueAfter(5000, m, 0.05, 24)).toBeCloseTo(20_000, 6);
    expect(goalRequiredMonthly(30_000, 20_000, 0.05, 24)).toBe(0);
    expect(goalRequiredMonthly(19_000, 20_000, 0.06, 12)).toBe(0); // growth alone
    expect(goalRequiredMonthly(1000, 2000, 0.05, 0)).toBeNull();
    const p = goalPath(1000, 100, 0, 3);
    expect(p).toEqual([1000, 1100, 1200, 1300]);
  });
});

describe('status', () => {
  const values = new Map([['acc:a', 4000]]);
  const ctx = { data: {}, values, planReturn: 0, today: '2026-12-21' };
  it('on track, behind, reached, overdue, no target, done', () => {
    const base = goal({ sources: [{ key: 'acc:a', share: 1 }] }); // 4000 of 10 000 in 12 months → 500/month
    const s = goalStatus(base, ctx);
    expect(s.required).toBeCloseTo(500);
    expect(s.progress).toBeCloseTo(0.4);
    expect(s.state).toBe('behind');
    expect(s.retFrom).toBe('plan');
    expect(goalStatus({ ...base, monthly: 500 }, ctx).state).toBe('on_track');
    expect(goalStatus({ ...base, targetEur: 3000 }, ctx).state).toBe('reached');
    expect(goalStatus({ ...base, targetDate: '2026-12-01' }, ctx).state).toBe('overdue');
    expect(goalStatus({ ...base, targetEur: undefined }, ctx).state).toBe('no_target');
    expect(goalStatus({ ...base, done: true }, ctx).state).toBe('done');
    const own = goalStatus({ ...base, ret: 0.1 }, { ...ctx, planReturn: null });
    expect(own.retFrom).toBe('goal');
    expect(own.required!).toBeLessThan(500);
    expect(goalStatus(base, { ...ctx, planReturn: null }).retFrom).toBe('none');
  });

  it('sorts and picks the nearest open goals', () => {
    const gs = [
      goal({ id: 'a', name: 'A', targetDate: '2028-01-01', priority: 'low' }),
      goal({ id: 'b', name: 'B', targetDate: '2027-06-01', priority: 'low' }),
      goal({ id: 'c', name: 'C', targetDate: '2027-06-01', priority: 'high' }),
      goal({ id: 'd', name: 'D', targetDate: '2027-01-01', done: true }),
    ];
    expect(sortGoals(gs).map(g => g.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(nearestGoals(gs, 2).map(g => g.id)).toEqual(['c', 'b']);
  });
});

describe('validation', () => {
  it('accepts goals and rejects bad ones', () => {
    const ok = goal({ sources: [{ key: 'portfolio', share: 0.2 }, { key: 'inst:i1', share: 1 }], link: { kind: 'lead', id: 'l1', pct: 0.15 }, monthly: 300, ret: 0.04 });
    expect(validateDoc('data', { ...emptyData(), goals: [ok] })).toEqual([]);
    expect(validateDoc('data', { ...emptyData(), goals: [{ ...ok, link: { kind: 'newBuild', id: 'p1', basis: 'down' } }] })).toEqual([]);
    expect(validateDoc('data', { ...emptyData(), goals: [{ ...ok, sources: [{ key: 'bad', share: 1 }] }] }).length).toBeGreaterThan(0);
    expect(validateDoc('data', { ...emptyData(), goals: [{ ...ok, sources: [{ key: 'portfolio', share: 1.5 }] }] }).length).toBeGreaterThan(0);
    expect(validateDoc('data', { ...emptyData(), goals: [{ ...ok, link: { kind: 'lead', id: 'l1' } }] }).length).toBeGreaterThan(0);
    expect(validateDoc('data', { ...emptyData(), goals: [{ ...ok, priority: 'urgent' }] }).length).toBeGreaterThan(0);
  });
});
