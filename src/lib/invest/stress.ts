// Stress test (Phase 8): an instant price shock per asset class applied to today's values.
// No model, no probabilities: "if equities fell X % overnight, what would the numbers be?".
import type { CompositionKey } from './report';
import type { AssetClass } from './types';

/** Classes that can be shocked on the dashboard (cash, government bonds and debts keep their nominal value). */
export const SHOCK_KEYS = ['equity', 'bond', 'pension', 'real_estate', 'other'] as const;
export type ShockKey = (typeof SHOCK_KEYS)[number];
export type Shocks = Partial<Record<ShockKey, number>>;

export const SHOCK_LABEL: Record<ShockKey, string> = {
  equity: 'Acțiuni', bond: 'Obligațiuni', pension: 'Pilon 2/3', real_estate: 'Imobiliare', other: 'Altele (aur…)',
};

/** Default: −20 % on equities only. */
export const DEFAULT_SHOCKS: Shocks = { equity: 0.2 };

export interface StressLine { key: CompositionKey; before: number; after: number; loss: number }
export interface StressResult { before: number; after: number; loss: number; lossPct: number; lines: StressLine[] }

/** A shock as a decimal fall (0.2 = −20 %), clamped to 0–100 %. Anything else counts as 0. */
export function clampShock(x: unknown): number {
  const n = Number(x);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1, n);
}

/** Cleans stored or typed shocks (unknown keys dropped, values clamped). */
export function normalizeShocks(raw: unknown): Shocks {
  const out: Shocks = {};
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SHOCKS };
  for (const k of SHOCK_KEYS) {
    const v = clampShock((raw as Record<string, unknown>)[k]);
    if (v > 0) out[k] = v;
  }
  return out;
}

/**
 * Applies the shocks to values by class (EUR). Only positive values fall: a negative part (debts) is unchanged.
 * Classes not in `shocks` keep their value.
 */
export function stressTest(parts: Partial<Record<CompositionKey, number>>, shocks: Shocks): StressResult {
  const lines: StressLine[] = [];
  let before = 0, after = 0;
  for (const [k, raw] of Object.entries(parts) as [CompositionKey, number][]) {
    const v = Number.isFinite(raw) ? raw : 0;
    const s = (SHOCK_KEYS as readonly string[]).includes(k) ? clampShock(shocks[k as ShockKey]) : 0;
    const a = v > 0 ? v * (1 - s) : v;
    before += v; after += a;
    if (Math.abs(v) >= 0.005) lines.push({ key: k, before: v, after: a, loss: v - a });
  }
  const loss = before - after;
  return { before, after, loss, lossPct: before > 0 ? loss / before : 0, lines };
}

/** Portfolio values by asset class → the same keys as the net-worth composition (gold counts as "other"). */
export function partsFromClasses(byClass: Partial<Record<AssetClass, number>>): Partial<Record<CompositionKey, number>> {
  const out: Partial<Record<CompositionKey, number>> = {};
  for (const [c, v] of Object.entries(byClass) as [AssetClass, number][]) {
    const k: CompositionKey = c === 'gold' ? 'other' : c;
    out[k] = (out[k] ?? 0) + v;
  }
  return out;
}
