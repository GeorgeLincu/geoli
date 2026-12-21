// Financial goals (/vault/invest/obiective/ + dashboard card). Pure functions, no DOM.
//
// Conventions (also on the page):
// - A goal's target is in EUR of the target date (a down payment is a fixed nominal amount), so the money is grown
//   with a NOMINAL return: the goal's own `ret`, else the plan's real return turned nominal with the plan's inflation
//   ((1 + real) × (1 + inflation) − 1, same inputs as the Plan page).
// - Monthly compounding, contributions at the end of each month. `requiredMonthly` on the Plan page works in whole
//   years; goals are often months away, so the same idea is done per month here.
// - The money already there is a share of today's EUR value of the sources George assigned (accounts, the whole
//   portfolio, net-worth assets or one instrument). Nothing is moved or reserved anywhere else.
import type { FinancialGoal, GoalPriority, InvestData, TargetAllocation, Settings } from './types';
import type { NetWorthAt } from './networth';
import type { Valuation } from './portfolio';
import { DEFAULTS, normalizeWeights, portfolioStats, weightsFromTargets } from './projection';
import { newBuildCalc, effectivePrice } from './leads';

export const GOAL_PRIORITY_LABEL: Record<GoalPriority, string> = { high: 'Mare', medium: 'Medie', low: 'Mică' };
const PRIORITY_ORDER: Record<GoalPriority, number> = { high: 0, medium: 1, low: 2 };

// ─── Target ───

export interface GoalTarget {
  /** EUR, null when the linked item has no price yet (or was deleted) */
  amount: number | null;
  from: 'manual' | 'newBuild' | 'lead';
  /** Name of the linked project / lead */
  linkName?: string;
  /** Why there is no amount */
  problem?: string;
}

export function goalTarget(g: FinancialGoal, data: Pick<InvestData, 'newBuilds' | 'propertyLeads'>): GoalTarget {
  const link = g.link;
  if (!link) return g.targetEur !== undefined ? { amount: g.targetEur, from: 'manual' } : { amount: null, from: 'manual', problem: 'Lipsește suma țintă.' };
  if (link.kind === 'newBuild') {
    const p = data.newBuilds?.projects.find(x => x.id === link.id);
    if (!p) return { amount: null, from: 'newBuild', problem: 'Proiectul legat nu mai există (Bloc nou).' };
    const c = newBuildCalc(p);
    if (c.total === null) return { amount: null, from: 'newBuild', linkName: p.name, problem: 'Proiectul nu are încă prețul fără TVA.' };
    if (link.basis === 'down') {
      if (p.downTotal === undefined) return { amount: null, from: 'newBuild', linkName: p.name, problem: 'Proiectul nu are „Avans total țintă”.' };
      return { amount: c.total * p.downTotal, from: 'newBuild', linkName: p.name };
    }
    return { amount: c.beforeHandover, from: 'newBuild', linkName: p.name };
  }
  const l = data.propertyLeads?.find(x => x.id === link.id);
  if (!l) return { amount: null, from: 'lead', problem: 'Lead-ul legat nu mai există (Lead-uri).' };
  const price = effectivePrice(l);
  if (price === undefined) return { amount: null, from: 'lead', linkName: l.title, problem: 'Lead-ul nu are încă preț.' };
  return { amount: price * link.pct, from: 'lead', linkName: l.title };
}

// ─── Sources (money assigned) ───

export interface GoalSourceOption {
  key: string;
  label: string;
  group: 'Portofoliu' | 'Conturi' | 'Instrumente' | 'Avere netă';
  valueEur: number;
}

/**
 * Everything a goal can draw from, with today's EUR value: the whole portfolio (without Pillar 2/3), each portfolio
 * account, each instrument held (from the valuation, EUR only, so a missing RON rate doesn't hide anything) and each
 * net-worth asset.
 */
export function goalSourceOptions(data: Pick<InvestData, 'instruments' | 'accounts'>, nw: Pick<NetWorthAt, 'items'>, valuation: Pick<Valuation, 'holdings'> | null): GoalSourceOption[] {
  const out: GoalSourceOption[] = [];
  const byAcc = new Map<string, number>();
  const byInst = new Map<string, number>();
  for (const h of valuation?.holdings ?? []) {
    if (h.valueEur === null) continue;
    byAcc.set(h.accountId, (byAcc.get(h.accountId) ?? 0) + h.valueEur);
    if (h.kind === 'position' && h.instrumentId) byInst.set(h.instrumentId, (byInst.get(h.instrumentId) ?? 0) + h.valueEur);
  }
  const accounts = data.accounts.filter(a => byAcc.has(a.id) || !a.closed);
  const isPension = (t: string) => t === 'pillar2' || t === 'pillar3';
  const invest = accounts.filter(a => !isPension(a.type));
  if (invest.length) out.push({ key: 'portfolio', label: 'Tot portofoliul (fără Pilon II/III)', group: 'Portofoliu', valueEur: invest.reduce((s, a) => s + (byAcc.get(a.id) ?? 0), 0) });
  for (const a of accounts) out.push({ key: `acc:${a.id}`, label: a.name, group: 'Conturi', valueEur: byAcc.get(a.id) ?? 0 });
  const names = new Map(data.instruments.map(i => [i.id, i.ticker ? `${i.ticker} · ${i.name}` : i.name]));
  for (const [id, v] of byInst) out.push({ key: `inst:${id}`, label: names.get(id) ?? id, group: 'Instrumente', valueEur: v });
  for (const a of nw.items) if (a.kind === 'asset' && a.valueEur !== null) out.push({ key: `asset:${a.id}`, label: a.name, group: 'Avere netă', valueEur: a.valueEur });
  return out;
}

export const sourceValues = (options: readonly GoalSourceOption[]) => new Map(options.map(o => [o.key, o.valueEur]));

/** EUR of the goal's sources today; `missing` = keys that no longer exist (deleted account, sold instrument…). */
export function goalCurrent(g: Pick<FinancialGoal, 'sources'>, values: ReadonlyMap<string, number>): { eur: number; missing: string[] } {
  let eur = 0;
  const missing: string[] = [];
  for (const s of g.sources) {
    const v = values.get(s.key);
    if (v === undefined) { missing.push(s.key); continue; }
    eur += v * s.share;
  }
  return { eur, missing };
}

export interface SourceUse { key: string; share: number; goals: string[] }

/**
 * Shares of the same source summed over the open goals. Over 1 = the same euro is counted twice.
 * `overlap` = the whole portfolio is assigned while some account/instrument of it is too (possible double count).
 */
export function sourceUsage(goals: readonly FinancialGoal[]): { uses: SourceUse[]; over: SourceUse[]; overlap: boolean } {
  const map = new Map<string, SourceUse>();
  for (const g of goals) {
    if (g.done) continue;
    for (const s of g.sources) {
      const u = map.get(s.key) ?? { key: s.key, share: 0, goals: [] };
      u.share += s.share;
      if (!u.goals.includes(g.name)) u.goals.push(g.name);
      map.set(s.key, u);
    }
  }
  const uses = [...map.values()];
  const keys = new Set(uses.map(u => u.key));
  const overlap = keys.has('portfolio') && uses.some(u => u.key.startsWith('acc:') || u.key.startsWith('inst:'));
  return { uses, over: uses.filter(u => u.share > 1 + 1e-9), overlap };
}

// ─── Return ───

export interface GoalReturn {
  /** Yearly nominal return used for goals without their own */
  nominal: number | null;
  real: number | null;
  inflation: number;
  source: 'override' | 'allocation' | null;
}

/** The plan's expected real return (George's override, else the allocation's), turned nominal with the plan's inflation. */
export function planGoalReturn(settings: Settings, targets: readonly TargetAllocation[]): GoalReturn {
  const p = settings.projection ?? {};
  const inflation = settings.inflation ?? DEFAULTS.inflation;
  let real: number | null = null, source: GoalReturn['source'] = null;
  if (p.returnOverride !== undefined) { real = p.returnOverride; source = 'override'; }
  else {
    const w = normalizeWeights(targets.length ? weightsFromTargets([...targets]) : (p.weights ?? {}));
    if (Object.keys(w).length) { real = portfolioStats(w, p.assumptions, p.correlation ?? DEFAULTS.correlation).ret; source = 'allocation'; }
  }
  return { real, inflation, source, nominal: real === null ? null : (1 + real) * (1 + inflation) - 1 };
}

// ─── Monthly maths ───

/** Whole months from `from` to `to` (a month counts once its day is reached); never negative. */
export function monthsUntil(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const m = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  return Math.max(0, m);
}

const monthlyRate = (yearly: number) => Math.pow(1 + yearly, 1 / 12) - 1;
/** Value after `months` of `monthly` paid at month end, per unit growth factor. */
const annuity = (i: number, n: number) => (Math.abs(i) < 1e-12 ? n : (Math.pow(1 + i, n) - 1) / i);

/** Value after `months` with today's money growing at `yearly` and `monthly` added at each month end. */
export function goalValueAfter(current: number, monthly: number, yearly: number, months: number): number {
  const i = monthlyRate(yearly);
  return current * Math.pow(1 + i, months) + monthly * annuity(i, months);
}

/** Monthly amount needed to reach `target` in `months`; 0 if growth alone is enough, null if there is no time left. */
export function goalRequiredMonthly(current: number, target: number, yearly: number, months: number): number | null {
  if (current >= target) return 0;
  if (months <= 0) return null;
  const i = monthlyRate(yearly);
  const grown = current * Math.pow(1 + i, months);
  if (grown >= target) return 0;
  return (target - grown) / annuity(i, months);
}

/** Month-by-month path (month 0 = today) for the chart. */
export function goalPath(current: number, monthly: number, yearly: number, months: number): number[] {
  const out: number[] = [];
  for (let m = 0; m <= months; m++) out.push(goalValueAfter(current, monthly, yearly, m));
  return out;
}

// ─── Status ───

export type GoalState = 'done' | 'reached' | 'on_track' | 'behind' | 'overdue' | 'no_target';
export const GOAL_STATE_LABEL: Record<GoalState, string> = {
  done: 'Încheiat', reached: 'Atins', on_track: 'Pe drum bun', behind: 'Rămâi în urmă', overdue: 'Termen depășit', no_target: 'Fără țintă',
};

export interface GoalStatus {
  goal: FinancialGoal;
  target: GoalTarget;
  current: number;
  missingSources: string[];
  /** current / target, capped at 1 (null without a target) */
  progress: number | null;
  months: number;
  /** Yearly nominal return used (null = no plan return and no own return) */
  ret: number | null;
  retFrom: 'goal' | 'plan' | 'none';
  required: number | null;
  /** Value at the target date with the planned monthly amount (0 when none) */
  projected: number | null;
  /** projected − target (positive = surplus) */
  gap: number | null;
  state: GoalState;
}

export function goalStatus(g: FinancialGoal, ctx: { data: Pick<InvestData, 'newBuilds' | 'propertyLeads'>; values: ReadonlyMap<string, number>; planReturn: number | null; today: string }): GoalStatus {
  const target = goalTarget(g, ctx.data);
  const { eur: current, missing } = goalCurrent(g, ctx.values);
  const months = monthsUntil(ctx.today, g.targetDate);
  const retFrom: GoalStatus['retFrom'] = g.ret !== undefined ? 'goal' : ctx.planReturn !== null ? 'plan' : 'none';
  const ret = g.ret ?? ctx.planReturn;
  const r = ret ?? 0;
  const T = target.amount;
  const required = T === null ? null : goalRequiredMonthly(current, T, r, months);
  const projected = T === null ? null : goalValueAfter(current, g.monthly ?? 0, r, months);
  const gap = T === null || projected === null ? null : projected - T;
  let state: GoalState;
  if (g.done) state = 'done';
  else if (T === null) state = 'no_target';
  else if (current >= T) state = 'reached';
  else if (g.targetDate < ctx.today) state = 'overdue';
  else state = (gap ?? -1) >= -0.005 * T ? 'on_track' : 'behind';
  return {
    goal: g, target, current, missingSources: missing,
    progress: T === null ? null : T <= 0 ? 1 : Math.min(1, Math.max(0, current / T)),
    months, ret, retFrom, required, projected, gap, state,
  };
}

/** Open goals first, by target date, then priority, then name. */
export function sortGoals<T extends Pick<FinancialGoal, 'done' | 'targetDate' | 'priority' | 'name'>>(goals: readonly T[]): T[] {
  return [...goals].sort((a, b) =>
    Number(!!a.done) - Number(!!b.done) || a.targetDate.localeCompare(b.targetDate)
    || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.name.localeCompare(b.name, 'ro'));
}

/** The `n` nearest open goals (dashboard card). */
export const nearestGoals = <T extends Pick<FinancialGoal, 'done' | 'targetDate' | 'priority' | 'name'>>(goals: readonly T[], n = 3) =>
  sortGoals(goals.filter(g => !g.done)).slice(0, n);
