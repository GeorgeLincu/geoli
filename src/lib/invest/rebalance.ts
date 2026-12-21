// Full rebalancing (buy AND sell) to George's own target allocation — the „Alocare” tab.
// Numbers only: what moves where and what the sales would realise. The tax is estimated on the page
// with tax-ro.ts (whatif.ts withdrawalTax), on top of the year's realised income.
import type { FxSource } from './fx';
import type { TargetAllocation } from './types';
import { convert } from './fx';
import { matchTarget, type Holding } from './portfolio';
import type { SaleLine } from './whatif';

export interface RebalanceRow {
  target: TargetAllocation;
  valueEur: number;
  targetEur: number;
  /** + buy, − sell (EUR) */
  deltaEur: number;
}

export interface BuyLine { targetId: string; label: string; amountEur: number; instrumentId?: string }

export interface RebalancePlan {
  rows: RebalanceRow[];
  sells: SaleLine[];
  buys: BuyLine[];
  /** Total after the new money (EUR) */
  totalEur: number;
  soldEur: number;
  boughtEur: number;
  /** Holdings that match no target row: left alone */
  unmatchedEur: number;
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Brings every target row to its weight of (current total + new money). Rows above target sell
 * proportionally across their positions (cash and pensions are not sold); rows below buy, in the row's own
 * instrument or else the row's largest position. Moves smaller than `minTradeEur` are skipped.
 */
export function fullRebalance(holdings: readonly Holding[], targets: readonly TargetAllocation[], newMoneyEur: number, fx: FxSource, date: string, minTradeEur = 1): RebalancePlan {
  const byTarget = new Map<string, Holding[]>();
  let matched = 0, unmatched = 0;
  for (const h of holdings) {
    const v = h.valueEur ?? 0;
    const t = matchTarget(h, targets);
    if (!t) { unmatched += v; continue; }
    matched += v;
    byTarget.set(t.id, [...(byTarget.get(t.id) ?? []), h]);
  }
  const weightSum = targets.reduce((s, t) => s + t.weight, 0) || 1;
  const totalEur = matched + Math.max(0, newMoneyEur);
  const rows: RebalanceRow[] = targets.map(t => {
    const valueEur = (byTarget.get(t.id) ?? []).reduce((s, h) => s + (h.valueEur ?? 0), 0);
    const targetEur = (t.weight / weightSum) * totalEur;
    return { target: t, valueEur, targetEur, deltaEur: targetEur - valueEur };
  });

  const sells: SaleLine[] = [];
  const buys: BuyLine[] = [];
  for (const r of rows) {
    if (Math.abs(r.deltaEur) < minTradeEur) continue;
    const pool = (byTarget.get(r.target.id) ?? []).filter(h => h.kind === 'position' && (h.valueEur ?? 0) > 0 && (h.quantity ?? 0) > 0);
    if (r.deltaEur < 0) {
      const poolEur = pool.reduce((s, h) => s + (h.valueEur ?? 0), 0);
      const share = poolEur > 0 ? Math.min(1, -r.deltaEur / poolEur) : 0;
      for (const h of pool) {
        if (share <= 0) break;
        const qty = r6((h.quantity ?? 0) * share);
        const value = h.value * share;
        const avg = h.cost !== undefined && h.quantity ? h.cost / h.quantity : 0;
        const gain = value - qty * avg;
        sells.push({
          key: h.key, accountId: h.accountId, instrumentId: h.instrumentId!, currency: h.currency, quantity: qty,
          valueEur: (h.valueEur ?? 0) * share, value, gain, gainRon: convert(fx, gain, h.currency, 'RON', date),
        });
      }
    } else {
      const own = r.target.instrumentId ?? [...pool].sort((a, b) => (b.valueEur ?? 0) - (a.valueEur ?? 0))[0]?.instrumentId;
      buys.push({ targetId: r.target.id, label: r.target.label, amountEur: r.deltaEur, instrumentId: own });
    }
  }
  return {
    rows, sells, buys, totalEur, unmatchedEur: unmatched,
    soldEur: sells.reduce((s, l) => s + l.valueEur, 0), boughtEur: buys.reduce((s, b) => s + b.amountEur, 0),
  };
}
