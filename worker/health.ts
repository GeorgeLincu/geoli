// "Stare sistem" for /vault/invest/ (owner only; routed from invest.ts).
//
//   GET /vault/api/invest/health   → HealthReport (src/lib/invest/health.ts)
//
// Read-only: it only reads the status files the cron already writes (market-status, alerts-state,
// monthly-state, history index) plus data.json and this/last year's price files for the latest price dates.
// It never writes to R2 and never calls anything outside Cloudflare.
import type { Env } from './index';
import { emailList } from './auth';
import { error, json } from './http';
import { INVEST_PREFIX as P, getJson } from './store';
import type { InvestData } from '../src/lib/invest/types';
import { latestPrice, type MarketStatus, type PricesYear } from '../src/lib/invest/market';
import { withDefaults, type AlertState } from '../src/lib/invest/alerts';
import { withMonthlyDefaults, type MonthlyState } from '../src/lib/invest/monthly';
import type { HistoryIndex } from '../src/lib/invest/drawdown';
import { buildHealth } from '../src/lib/invest/health';

export async function handleHealthApi(request: Request, env: Env, sub: string): Promise<Response> {
  if (sub !== '' || (request.method !== 'GET' && request.method !== 'HEAD')) return error(404, 'Not found');
  const now = new Date().toISOString();
  const y = Number(now.slice(0, 4));
  const [data, market, alertSettings, alertState, monthlySettings, monthlyState, history, pricesPrev, pricesNow] = await Promise.all([
    getJson<InvestData>(env, `${P}data.json`),
    getJson<MarketStatus>(env, `${P}market-status.json`),
    getJson(env, `${P}alerts.json`),
    getJson<AlertState>(env, `${P}alerts-state.json`),
    getJson(env, `${P}monthly.json`),
    getJson<MonthlyState>(env, `${P}monthly-state.json`),
    getJson<HistoryIndex>(env, `${P}history/index.json`),
    getJson<PricesYear>(env, `${P}prices/${y - 1}.json`),
    getJson<PricesYear>(env, `${P}prices/${y}.json`),
  ]);
  const instruments = data?.instruments ?? [];
  const priceDocs = [pricesPrev, pricesNow].filter((d): d is PricesYear => !!d);
  const latestPrices: Record<string, string> = {};
  for (const i of instruments) {
    const p = latestPrice(priceDocs, i.id);
    if (p) latestPrices[i.id] = p.date;
  }
  const report = buildHealth({
    now, market, instruments, transactions: data?.transactions ?? [], latestPrices, history,
    alertsEnabled: withDefaults(alertSettings).emailEnabled,
    alertState,
    monthlySettings: withMonthlyDefaults(monthlySettings),
    monthlyState,
    emailConfigured: !!env.CONTACT_EMAIL && emailList(env.INVEST_EMAILS).length > 0,
  });
  return json(report);
}
