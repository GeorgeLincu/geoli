// /vault/invest/ dashboard — "Taxe: anul acesta" card. Shown in November–December, and whenever the CASS base
// is within the distance set on Taxe → Anul acesta of the next threshold. Numbers only; the details are on the Taxe page.
import { loadDocOnce, loadMarketOnce } from './api';
import { todayIso } from './dom';
import { manualFx, chainFx } from '../../lib/invest/fx';
import { manualPrices, chainPrices } from '../../lib/invest/prices';
import { bnrFx, marketYears, storePrices } from '../../lib/invest/market-sources';
import { unconfirmedParams } from '../../lib/invest/tax-ro';
import { yearPlan, yearEndCardVisibility, DEFAULT_CASS_ALERT_RON } from '../../lib/invest/tax-plan';

const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const lei0 = (n: number) => `${NF0.format(n)} lei`;

async function run() {
  const card = document.getElementById('taxPlanCard');
  if (!card) return;
  const today = todayIso();
  const [data, rules] = await Promise.all([loadDocOnce('data'), loadDocOnce('tax-rules').catch(() => null)]);
  if (!data.exists || !rules?.exists || !rules.doc.years.length) return;
  const market = await loadMarketOnce(marketYears(data.doc.transactions.map(t => t.date), today)).catch(() => ({ fx: [], prices: [] }));
  const fx = chainFx(bnrFx(market.fx), manualFx(data.doc.fxRates ?? []));
  const prices = chainPrices(manualPrices(data.doc.prices ?? []), storePrices(market.prices, data.doc.instruments, fx));
  const y = yearPlan({ data: data.doc, rules: rules.doc, fxDocs: market.fx, fx, prices, today });
  if (!y) return;
  const alertRon = rules.doc.planning?.cassAlertRon ?? DEFAULT_CASS_ALERT_RON;
  const vis = yearEndCardVisibility(today, y.plan.cass, alertRon);
  if (!vis.show) return;

  const { plan, offset } = y;
  const c = plan.cass;
  const set = (k: string, v: string, note?: string) => {
    const dd = card.querySelector<HTMLElement>(`[data-tp="${k}"]`);
    if (!dd) return;
    dd.textContent = v;
    if (note) { const s = document.createElement('small'); s.textContent = note; dd.append(s); }
  };
  set('payable', lei0(plan.du.payable), `impozit ${lei0(plan.du.incomeTax)} + CASS ${lei0(plan.du.cass)}`);
  set('cass', c.tier ? lei0(c.due) : '0 lei', c.tier ? `pragul ${c.tier}` : 'sub primul prag');
  set('toNext', c.toNext === null ? 'ultimul prag' : lei0(c.toNext), c.extraCass === null ? undefined : `apoi CASS +${lei0(c.extraCass)}`);
  set('unrealized', offset.count ? lei0(offset.lossRon) : '0 lei',
    offset.count ? `${offset.count === 1 ? 'o poziție' : `${offset.count} poziții`}; impozit ${offset.taxDelta < 0 ? '−' : '+'}${lei0(Math.abs(offset.taxDelta))} dacă ${offset.count === 1 ? 'ar fi realizată' : 'ar fi realizate'}` : undefined);

  const why: string[] = [];
  if (vis.season) why.push(`Se apropie sfârșitul anului ${plan.year}.`);
  if (vis.nearThreshold) why.push(`Baza CASS e la ${lei0(c.toNext ?? 0)} de pragul următor (alerta ta: ${lei0(alertRon)}).`);
  document.getElementById('tpWhy')!.textContent = why.join(' ');
  const unconf = unconfirmedParams(plan.set).length;
  document.getElementById('tpNote')!.textContent = `Informativ, din tranzacțiile de până azi.${unconf ? ` ${unconf} parametri fiscali neconfirmați — cifre provizorii.` : ''}${plan.exactRules ? '' : ` Parametrii folosiți sunt cei din ${plan.set.year}.`}`;
  card.hidden = false;
}

run().catch(() => { /* the card stays hidden; the Taxe page shows the error */ });
