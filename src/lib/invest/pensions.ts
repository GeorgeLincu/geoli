// Pillar II / Pillar III projection for the Pensie page (quick calculator; nothing is saved).
// All amounts in EUR of today (real): contributions and return are real, like the rest of the plan.
import { grow } from './projection';

export interface PillarInput {
  /** Balance today */
  balance: number;
  /** Monthly contribution today */
  monthly: number;
  /** Yearly real change of the contribution (salary growth), decimal */
  contributionGrowth?: number;
  /** Expected real return after the fund's own costs, decimal */
  realReturn: number;
  /** Yearly administration fee on the balance, decimal (if the return above is before fees) */
  fee?: number;
  years: number;
}

/** Year-by-year balance until retirement (index 0 = today). */
export function projectPillar(p: PillarInput): number[] {
  const r = (1 + p.realReturn) * (1 - Math.max(0, p.fee ?? 0)) - 1;
  const out = [p.balance];
  let c = p.monthly * 12;
  for (let y = 1; y <= Math.max(0, Math.round(p.years)); y++) {
    out.push(grow(out[y - 1], r, c));
    c *= 1 + (p.contributionGrowth ?? 0);
  }
  return out;
}

/** Equal yearly payout that uses up `capital` over `years`, while the rest keeps earning `realReturn` (annuity, paid at the start of each year). */
export function yearlyPayout(capital: number, years: number, realReturn: number): number {
  if (!(years > 0) || capital <= 0) return 0;
  if (Math.abs(realReturn) < 1e-9) return capital / years;
  const v = 1 / (1 + realReturn);
  return capital / ((1 - Math.pow(v, years)) / (1 - v));
}
