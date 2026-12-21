// Shared by the Obiective page and the Panou card: today's EUR value of every source a goal can draw from,
// and the plan's return. Logic in src/lib/invest/goals.ts; this file only wires the price/FX sources.
import type { InvestData } from '../../lib/invest/types';
import type { FxYear, PricesYear } from '../../lib/invest/market';
import { manualFx, chainFx } from '../../lib/invest/fx';
import { manualPrices, chainPrices } from '../../lib/invest/prices';
import { bnrFx, marketYears, storePrices } from '../../lib/invest/market-sources';
import { computeLedger } from '../../lib/invest/ledger';
import { valuePortfolio } from '../../lib/invest/portfolio';
import { netWorthAt } from '../../lib/invest/networth';
import { goalSourceOptions, sourceValues, planGoalReturn, type GoalSourceOption, type GoalReturn } from '../../lib/invest/goals';

export interface GoalContext {
  options: GoalSourceOption[];
  values: Map<string, number>;
  plan: GoalReturn;
  missingFx: string[];
}

/** Years of market data needed for today's values (every year with a transaction, plus the current one). */
export const goalMarketYears = (data: InvestData, today: string) => {
  const years = marketYears(data.transactions.map(t => t.date), today);
  const prev = Number(today.slice(0, 4)) - 1;
  return years.includes(prev) ? years : [prev, ...years];
};

export function goalContext(data: InvestData, market: { fx: FxYear[]; prices: PricesYear[] }, today: string): GoalContext {
  const fx = chainFx(bnrFx(market.fx), manualFx(data.fxRates ?? []));
  const prices = chainPrices(manualPrices(data.prices ?? []), storePrices(market.prices, data.instruments, fx));
  const nw = netWorthAt(data, { fx, prices }, today);
  const valuation = data.accounts.length ? valuePortfolio(data, computeLedger(data, fx, today), prices, fx, today) : null;
  const options = goalSourceOptions(data, nw, valuation);
  // Only what has no EUR value is left out of the goals (a missing RON rate doesn't matter here)
  const missing = new Set<string>();
  for (const h of valuation?.holdings ?? []) if (h.valueEur === null) missing.add(h.currency);
  for (const it of nw.items) if (it.kind === 'asset' && it.valueEur === null) missing.add(it.currency);
  return { options, values: sourceValues(options), plan: planGoalReturn(data.settings, data.targets), missingFx: [...missing].sort() };
}
