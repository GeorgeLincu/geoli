// /vault/invest/portofoliu/ — ledger CRUD, positions, allocation vs target, bond ladder, pensions, CSV.
// All maths lives in src/lib/invest/; this file reads forms, saves data.json and renders.
// Every table is built with DOM APIs (textContent), never innerHTML, so user text can't inject markup.
import type { EChartsCoreOption } from 'echarts/core';
import { loadDoc, saveDoc, loadMarket, setManualPrice, type Loaded } from './api';
import { mountChart, axisStyle, type ChartTheme } from './charts';
import { initSourceLookup } from './source-lookup';
import { parsePriceSource } from '../../lib/invest/market';
import { toast } from './common';
import { h, todayIso, fmtDate, type Child } from './dom';
import { validateDoc } from '../../lib/invest/validate';
import { checkTransaction } from '../../lib/invest/tx-check';
import { fromEur } from '../../lib/invest/display-currency';
import { displayCurrency, onCurrencyChange } from './currency';
import { emptyData, type InvestData, type Transaction, type Account, type Instrument, type TargetAllocation, type Currency, type TxType, type AccountType, type AssetClass, type Region } from '../../lib/invest/types';
import { computeLedger, yearTotals, type Ledger } from '../../lib/invest/ledger';
import { manualFx, chainFx, type FxSource } from '../../lib/invest/fx';
import { manualPrices, chainPrices, type PriceSource } from '../../lib/invest/prices';
import { bnrFx, storePrices, manualPriceRows, marketYears } from '../../lib/invest/market-sources';
import { latestFx, type FxYear, type PricesYear } from '../../lib/invest/market';
import { valuePortfolio, allocationTree, computeDrift, rebalanceWithContribution, bondLadder, exposureBy, unrealizedByAccount, type Valuation, type Holding } from '../../lib/invest/portfolio';
import { parseRoBondTicker, isGovBond, bondCashflows, flowsByYear, setTransactionsCurrency, pastCoupons } from '../../lib/invest/gov-bonds';
import { gainsByYear } from '../../lib/invest/gains';
import { fullRebalance } from '../../lib/invest/rebalance';
import { withdrawalTax } from '../../lib/invest/whatif';
import { rulesFor, unconfirmedParams } from '../../lib/invest/tax-ro';
import { taxResults } from '../../lib/invest/report';
import type { TaxRules } from '../../lib/invest/types';
import { buildHistory } from '../../lib/invest/report';
import { performance, headline, benchmarkLine, priceEurOf, type PerfRow } from '../../lib/invest/performance';
import { transactionsCsv } from '../../lib/invest/csv';
import { ACCOUNT_TYPE_LABEL, ASSET_CLASS_LABEL, REGION_LABEL, TX_TYPE_LABEL } from '../../lib/invest/labels';

// ─── Small helpers ───

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];


const nf = (min: number, max: number) => new Intl.NumberFormat('ro-RO', { minimumFractionDigits: min, maximumFractionDigits: max });
const NF2 = nf(2, 2), NF0 = nf(0, 0), NFQ = nf(0, 6), NF1 = nf(1, 1);
const money = (n: number | null | undefined, cur?: string) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${NF2.format(n)}${cur ? ` ${cur}` : ''}`);
const money0 = (n: number | null | undefined, cur?: string) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${NF0.format(n)}${cur ? ` ${cur}` : ''}`);
const qty = (n: number | undefined) => (n === undefined ? '' : NFQ.format(n));
const pct = (n: number) => `${NF1.format(n * 100)}%`;
const pp = (n: number) => `${n >= 0 ? '+' : ''}${NF1.format(n * 100)} pp`;
/** ECharts tooltip formatters return HTML: escape anything the user typed. */
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const signClass = (n: number | null | undefined) => (n === null || n === undefined || Math.abs(n) < 1e-9 ? '' : n > 0 ? 'pf-pos' : 'pf-neg');

/** Parses "1.234,5", "1234.5", "1 234,5" → number. Empty → undefined. Invalid → NaN. */
function parseNum(s: FormDataEntryValue | null): number | undefined {
  const t = String(s ?? '').trim().replace(/\s/g, '');
  if (!t) return undefined;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

const newId = () => crypto.randomUUID();

function table(el: HTMLElement, head: (string | [string, 'num'])[], rows: HTMLElement[], empty: string, foot?: HTMLElement) {
  el.replaceChildren(
    h('thead', {}, h('tr', {}, ...head.map(c => (Array.isArray(c) ? h('th', { class: 'num', scope: 'col' }, c[0]) : h('th', { scope: 'col' }, c))))),
    h('tbody', {}, ...(rows.length ? rows : [h('tr', { class: 'pf-empty' }, h('td', { colspan: String(head.length) }, empty))])),
  );
  if (foot) el.append(h('tfoot', {}, foot));
}
const td = (v: Child, cls?: string) => h('td', { class: cls }, v);
const num = (v: Child, extra = '') => h('td', { class: `num ${extra}`.trim() }, v);

function actionButtons(onEdit: (() => void) | null, onDelete: () => void, what: string) {
  const box = h('div', { class: 'pf-btns' });
  if (onEdit) {
    const b = h('button', { type: 'button', class: 'inv-btn', 'aria-label': `Editează ${what}` }, 'Editează');
    b.addEventListener('click', onEdit);
    box.append(b);
  }
  const d = h('button', { type: 'button', class: 'inv-btn', 'aria-label': `Șterge ${what}` }, 'Șterge');
  d.addEventListener('click', onDelete);
  box.append(d);
  return h('td', {}, box);
}

// ─── State ───

let loaded: Loaded<'data'> | null = null;
let data: InvestData = emptyData();
let ledger: Ledger;
let fx: FxSource;
let prices: PriceSource;
let valuation: Valuation;
let asOf = todayIso();
/** true once George picks another evaluation date; otherwise the page follows today (also when left open overnight) */
let asOfManual = false;
/** Phase 3 market store: BNR rates and prices (automatic closes + manual corrections) */
let fxDocs: FxYear[] = [];
let priceDocs: PricesYear[] = [];
let marketKey = '';

const accName = (id?: string) => data.accounts.find(a => a.id === id)?.name ?? '—';
const instById = (id?: string) => data.instruments.find(i => i.id === id);
const instName = (id?: string) => { const i = instById(id); return i ? (i.ticker ? `${i.ticker} · ${i.name}` : i.name) : '—'; };

function recompute() {
  // BNR first, manual rates only where BNR has nothing. Price store (manual corrections + automatic closes) first,
  // older manual prices kept in data.json last.
  fx = chainFx(bnrFx(fxDocs), manualFx(data.fxRates ?? []));
  prices = chainPrices(storePrices(priceDocs, data.instruments, fx), manualPrices(data.prices ?? []));
  ledger = computeLedger(data, fx, asOf);
  valuation = valuePortfolio(data, ledger, prices, fx, asOf);
}

/** Loads BNR rates and prices for every year with a transaction (and the current one), then re-renders. */
async function refreshMarket(force = false) {
  const years = marketYears(data.transactions.map(t => t.date), todayIso());
  const key = years.join(',');
  if (!force && key === marketKey) return;
  try {
    const m = await loadMarket(years);
    fxDocs = m.fx;
    priceDocs = m.prices;
    marketKey = key;
    renderAll();
  } catch (e) {
    toast(`Cursurile BNR și prețurile automate nu s-au încărcat: ${(e as Error).message}`, 'err');
  }
}

/** Applies a change to a copy of the data, validates, saves (ETag) and re-renders. */
async function commit(mutate: (d: InvestData) => void, okMessage: string): Promise<boolean> {
  if (!loaded) { toast('Datele nu s-au încărcat încă.', 'err'); return false; }
  const next = structuredClone(data);
  mutate(next);
  const problems = validateDoc('data', next);
  if (problems.length) { toast(`Date invalide: ${problems.slice(0, 2).join('; ')}`, 'err'); return false; }
  try {
    loaded = await saveDoc('data', loaded, next);
    data = next;
    renderAll();
    toast(okMessage);
    void refreshMarket(); // a transaction in a new year needs that year's rates
    return true;
  } catch (e) {
    toast((e as Error).message, 'err');
    return false;
  }
}

// ─── Select options (accounts / instruments) ───

function fillSelects() {
  for (const sel of $$<HTMLSelectElement>('select[data-accounts]')) {
    const cur = sel.value;
    const opts: HTMLElement[] = [];
    if (sel.dataset.optional !== undefined) opts.push(h('option', { value: '' }, sel.dataset.all ?? '—'));
    for (const a of data.accounts) opts.push(h('option', { value: a.id }, `${a.name}${a.closed ? ' (închis)' : ''}`));
    sel.replaceChildren(...opts);
    sel.value = cur;
    if (!sel.value && sel.options.length) sel.selectedIndex = 0;
  }
  for (const sel of $$<HTMLSelectElement>('select[data-pension-accounts]')) {
    const cur = sel.value;
    sel.replaceChildren(...data.accounts.filter(a => a.type === 'pillar2' || a.type === 'pillar3').map(a => h('option', { value: a.id }, a.name)));
    sel.value = cur;
    if (!sel.value && sel.options.length) sel.selectedIndex = 0;
  }
  for (const sel of $$<HTMLSelectElement>('select[data-instruments]')) {
    const cur = sel.value;
    const opts: HTMLElement[] = [];
    if (sel.dataset.optional !== undefined) opts.push(h('option', { value: '' }, sel.dataset.all ?? '—'));
    for (const i of [...data.instruments].sort((a, b) => a.name.localeCompare(b.name, 'ro'))) opts.push(h('option', { value: i.id }, instName(i.id)));
    sel.replaceChildren(...opts);
    sel.value = cur;
    if (!sel.value && sel.options.length) sel.selectedIndex = 0;
  }
}

// ─── Form helpers ───

function setForm(form: HTMLFormElement, values: Record<string, unknown>) {
  form.reset();
  for (const [k, v] of Object.entries(values)) {
    const field = form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement | null;
    if (!field) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = Boolean(v);
    else field.value = v === undefined || v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  }
  form.dispatchEvent(new Event('input'));
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Reads numbers and marks invalid fields. Returns null when something is invalid. */
function readNums(form: HTMLFormElement, names: string[]): Record<string, number | undefined> | null {
  const fd = new FormData(form);
  const out: Record<string, number | undefined> = {};
  let ok = true;
  for (const n of names) {
    const field = form.elements.namedItem(n) as HTMLInputElement | null;
    const v = parseNum(fd.get(n));
    const bad = v !== undefined && Number.isNaN(v);
    field?.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) ok = false;
    out[n] = v;
  }
  if (!ok) toast('Verifică numerele marcate cu roșu.', 'err');
  return ok ? out : null;
}
const text = (fd: FormData, k: string) => { const v = String(fd.get(k) ?? '').trim(); return v || undefined; };
/** Drops undefined keys so the strict validator doesn't see them. */
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}
function required(form: HTMLFormElement, names: string[]) {
  let ok = true;
  for (const n of names) {
    const f = form.elements.namedItem(n) as HTMLInputElement | null;
    const bad = !f || !String(f.value).trim();
    f?.setAttribute('aria-invalid', bad ? 'true' : 'false');
    if (bad) ok = false;
  }
  if (!ok) toast('Completează câmpurile obligatorii.', 'err');
  return ok;
}

// ─── Summary + warnings ───

function renderSummary() {
  const set = (k: string, v: string, cls = '') => { const e = $(`[data-sum="${k}"]`); e.textContent = v; e.className = cls; };
  set('eur', money0(valuation.totalEur, '€'));
  set('ron', money0(valuation.totalRon, 'lei'));
  const unreal = valuation.holdings.reduce((s, x) => {
    if (x.unrealized === undefined || (x.basis !== 'market' && x.basis !== 'face')) return s;
    const r = fx.rate(x.currency, asOf), e = fx.rate('EUR', asOf);
    return r && e ? s + (x.unrealized * r.ron) / e.ron : s;
  }, 0);
  // Unrealized gain in the display currency (header EUR/RON), at the BNR rate of the valuation date
  const cur = displayCurrency();
  const unrealShown = fromEur(unreal, cur, fx.rate('EUR', asOf)?.ron);
  set('unreal', unrealShown === null ? '—' : money0(unrealShown, cur === 'EUR' ? '€' : 'lei'), signClass(unrealShown));
  const unrealDt = $('[data-sum="unreal"]').previousElementSibling;
  if (unrealDt) unrealDt.textContent = `Câștig nerealizat — încă nevândut (${cur})`;
  const eurRon = fx.rate('EUR', asOf)?.ron;
  const shown = (eur: number) => { const v = fromEur(eur, cur, eurRon); return v === null ? '—' : money0(v, cur === 'EUR' ? '€' : 'lei'); };
  const accRows = unrealizedByAccount(valuation.holdings).map(r => h('tr', {},
    td(accName(r.accountId)), num(shown(r.valueEur)), num(r.costEur ? shown(r.costEur) : '—'),
    num(r.costEur ? shown(r.unrealizedEur) : '—', r.costEur ? signClass(r.unrealizedEur) : ''),
    num(r.costEur ? pct(r.unrealizedEur / r.costEur) : '—', signClass(r.unrealizedEur)),
    td(r.atCost ? `${r.atCost} fără preț` : ''),
  ));
  table($('#accountUnrealTable'), ['Cont', ['Valoare', 'num'], ['Cost poziții', 'num'], ['Câștig nerealizat', 'num'], ['%', 'num'], ''], accRows, 'Niciun cont cu poziții.');
  const y = yearTotals(ledger, Number(asOf.slice(0, 4)));
  set('real', money0(y.netGainRon, 'lei'), signClass(y.netGainRon));
  const all = yearTotals(computeLedger(data, fx), null);
  set('realAll', money0(all.netGainRon, 'lei'), signClass(all.netGainRon));
  set('income', money0(y.divRon - y.divTaxRon + y.intRon - y.intTaxRon, 'lei'));

  const msgs: string[] = [];
  if (valuation.missingFx.length) msgs.push(`Lipsesc cursuri valutare pentru: ${valuation.missingFx.join(', ')} (la ${fmtDate(asOf)} sau înainte). Cursurile BNR se iau automat în zilele lucrătoare (sau apasă „Actualizează acum” în Panou); altfel adaugă-le în „Cursuri & prețuri”. Până atunci acele valori nu intră în total.`);
  const noPriceList = valuation.holdings.filter(x => x.basis === 'cost');
  const noPrice = noPriceList.length;
  if (noPrice) msgs.push(`${noPrice === 1 ? 'O poziție nu are' : `${noPrice} poziții nu au`} preț, deci ${noPrice === 1 ? 'e evaluată' : 'sunt evaluate'} la cost și câștigul nerealizat apare 0: ${noPriceList.map(x => {
    const i = instById(x.instrumentId);
    const why = !i ? '' : isGovBond(i) ? ' — titlu de stat: completează valoarea nominală în „Titluri de stat”' : !i.priceSource ? ' — fără sursă de preț: deschide instrumentul și apasă „Găsește bursa”' : !parsePriceSource(i.priceSource) ? ` — sursa „${i.priceSource}” nu e validă: deschide instrumentul și apasă „Găsește bursa”` : ' — sursa nu a dat încă un preț: apasă „Actualizează acum” în Panou sau „Găsește bursa” la instrument';
    return `${i ? (i.ticker ? `${i.ticker} · ${i.name}` : i.name) : '?'} (${accName(x.accountId)})${why}`;
  }).join('; ')}.`);
  const wrongClass = data.instruments.filter(i => parseRoBondTicker(i.ticker) && i.assetClass !== 'gov_bond');
  if (wrongClass.length) msgs.push(`${wrongClass.map(i => i.ticker).join(', ')} ${wrongClass.length === 1 ? 'arată ca titlu de stat dar are' : 'arată ca titluri de stat dar au'} altă clasă (de ex. Acțiuni), deci intră greșit la alocare și la taxe. Rezolvi din tab-ul „Titluri de stat”.`);
  const txWarn = new Map<string, number>();
  for (const w of ledger.warnings) txWarn.set(w.message, (txWarn.get(w.message) ?? 0) + 1);
  for (const [m, c] of [...txWarn].slice(0, 6)) msgs.push(c > 1 ? `${m} (${c} tranzacții)` : m);
  if (all.missing) msgs.push(`${all.missing} vânzări / venituri nu au curs BNR pentru ziua lor, deci nu intră în câștigul realizat în lei. Apasă „Actualizează acum” în Panou (aduce cursurile pentru anii tranzacțiilor), apoi reîncarcă pagina.`);
  if (!ledger.realized.length && data.transactions.some(t => t.type === 'buy')) msgs.push('Câștigul realizat apare doar după o vânzare. Până atunci vezi câștigul nerealizat (pozițiile la prețul de azi).');
  const box = $('#warnings');
  box.replaceChildren(...msgs.map(m => h('li', {}, m)));
  box.hidden = msgs.length === 0;

  $('#loadState').textContent = data.transactions.length || data.accounts.length
    ? `${data.accounts.length} conturi · ${data.instruments.length} instrumente · ${data.transactions.length} tranzacții.`
    : 'Nu ai încă date. Începe cu tab-ul „Conturi & instrumente”: adaugă un cont, apoi instrumentele, apoi tranzacțiile.';
}

// ─── Positions ───

const BASIS_LABEL: Record<string, string> = { market: 'piață', face: 'nominal', cost: 'cost', pension: 'extras', cash: 'cash' };

function renderPositions() {
  const pos = valuation.holdings.filter(x => x.kind === 'position').sort((a, b) => (b.valueEur ?? 0) - (a.valueEur ?? 0));
  const totalEur = pos.reduce((s, x) => s + (x.valueEur ?? 0), 0);
  const rows = pos.map(x => {
    const p = ledger.positions.find(q => q.accountId === x.accountId && q.instrumentId === x.instrumentId)!;
    return h('tr', {},
      td(instName(x.instrumentId)), td(accName(x.accountId)), num(qty(x.quantity)),
      num(money(p.avgCost, x.currency)),
      num(h('span', {}, money(x.price, x.currency), ' ', h('span', { class: 'pf-tag', title: x.priceDate ? `din ${fmtDate(x.priceDate)}` : undefined }, BASIS_LABEL[x.basis]))),
      num(money(x.value, x.currency)), num(money0(x.valueEur, '€')), num(money0(x.valueRon, 'lei')),
      num(money(x.unrealized, x.currency), signClass(x.unrealized)),
      num(x.cost ? pct((x.unrealized ?? 0) / x.cost) : '—', signClass(x.unrealized)),
    );
  });
  table($('#positionsTable'),
    ['Instrument', 'Cont', ['Cantitate', 'num'], ['Cost mediu', 'num'], ['Preț', 'num'], ['Valoare', 'num'], ['EUR', 'num'], ['RON', 'num'], ['Câștig nerealizat', 'num'], ['%', 'num']],
    rows, 'Nicio poziție deschisă. Adaugă o cumpărare în tab-ul „Tranzacții”.',
    pos.length ? h('tr', {}, h('td', { colspan: '6' }, 'Total'), num(money0(totalEur, '€')), td(''), td(''), td('')) : undefined);

  renderPerformance();

  const cashRows = ledger.cash.filter(c => ledger.cashTracked.has(c.accountId)).map(c => h('tr', {},
    td(accName(c.accountId)), td(c.currency), num(money(c.amount, c.currency), signClass(c.amount)),
  ));
  table($('#cashTable'), ['Cont', 'Moneda', ['Sold', 'num']], cashRows, 'Niciun cont cu depuneri înregistrate.');
}

// ─── Return per position and account ───

/** Headline return: XIRR per year when held a year or more, else the plain total return. */
function retCell(r: PerfRow) {
  const hl = headline(r);
  if (hl.value === null) return num('—');
  return num(h('span', {}, pct(hl.value), ' ', h('span', { class: 'pf-tag', title: hl.annual ? 'XIRR: randament anual ponderat cu banii' : 'deținut sub un an: câștig total / bani investiți' }, hl.annual ? 'pe an' : 'total')), signClass(hl.value));
}

function renderPerformance() {
  const perf = performance(data, { fx, prices }, asOf);
  const gainCells = (r: PerfRow) => [
    num(money0(r.invested, '€')), num(money0(r.returned, '€')), num(money0(r.value, '€')),
    num(money0(r.gain, '€'), signClass(r.gain)), num(money0(r.realized, '€'), signClass(r.realized)), num(money0(r.income, '€')),
  ];
  const share = (x: number | null) => num(x === null ? '—' : pct(x), signClass(x));
  const rows = perf.positions.map(r => h('tr', {},
    td(h('span', {}, instName(r.instrumentId), r.open ? null : h('span', { class: 'pf-tag', title: 'vândută integral' }, ' închisă'))),
    td(accName(r.accountId)), ...gainCells(r), retCell(r), share(r.share),
  ));
  const t = perf.total;
  const base = Math.abs(t.gain) > 0.5 ? t.gain : null;
  const foot = perf.positions.length ? [
    h('tr', {}, h('td', { colspan: '5', title: 'Dobânzi la cash-ul din cont, comisioane fără instrument, schimbarea cursului pe cash' }, 'Alte elemente (cash, comisioane)'), num(money0(perf.otherGain, '€'), signClass(perf.otherGain)), td(''), td(''), td(''), share(base === null ? null : perf.otherGain / base)),
    h('tr', {}, td('Total portofoliu'), td(''), ...gainCells(t), retCell(t), share(base === null ? null : 1)),
  ] : [];
  table($('#perfTable'),
    ['Instrument', 'Cont', ['Investit', 'num'], ['Încasat înapoi', 'num'], ['Valoare', 'num'], ['Câștig total', 'num'], ['din care realizat', 'num'], ['Dividende + dobânzi nete', 'num'], ['Randament', 'num'], ['% din câștigul total', 'num']],
    rows, 'Nicio tranzacție încă.');
  if (foot.length) $('#perfTable').append(h('tfoot', {}, ...foot));

  const accRows = perf.accounts.map(r => h('tr', {}, td(accName(r.accountId)), ...gainCells(r), retCell(r)));
  table($('#accPerfTable'),
    ['Cont', ['Investit', 'num'], ['Încasat înapoi', 'num'], ['Valoare', 'num'], ['Câștig total', 'num'], ['din care realizat', 'num'], ['Dividende + dobânzi nete', 'num'], ['Randament', 'num']],
    accRows, 'Niciun cont cu tranzacții (Pilon 2/3 nu intră aici).',
    perf.accounts.length > 1 ? h('tr', {}, td('Total'), ...gainCells(t), retCell(t)) : undefined);

  const note = $('#perfNote');
  note.replaceChildren(...(perf.missingFx
    ? [h('li', {}, `${perf.missingFx} tranzacții sau poziții nu au curs BNR pentru ziua lor și au fost lăsate deoparte la randamente. Apasă „Actualizează acum” în Panou, apoi reîncarcă pagina.`)]
    : []));
  note.hidden = !perf.missingFx;
}

// ─── Transactions ───

function updateTxFields() {
  const form = $<HTMLFormElement>('#txForm');
  const type = (form.elements.namedItem('type') as HTMLSelectElement).value as TxType;
  for (const lab of $$<HTMLLabelElement>('label[data-show]', form)) lab.hidden = !lab.dataset.show!.split(' ').includes(type);
  const hints: Partial<Record<TxType, string>> = {
    buy: 'Cumpărare: cantitate × preț în moneda tranzacției; comisionul intră în costul mediu.',
    sell: 'Vânzare: costul mediu rămâne neschimbat; câștigul = încasare − comision − cost mediu × cantitate.',
    dividend: 'Dividend: suma brută și impozitul reținut la sursă (ex. 15% SUA cu W-8BEN).',
    interest: 'Dobândă / cupon: suma brută și impozitul reținut, dacă e cazul.',
    transfer: 'Transfer: cu instrument și cantitate mută titlurile (cu costul lor mediu); fără instrument mută cash.',
    deposit: 'Depunere de bani în cont. Odată ce un cont are depuneri, cash-ul lui intră în valoarea totală.',
  };
  $('#txHint').textContent = hints[type] ?? '';
}

function renderTransactions() {
  const filter = $<HTMLSelectElement>('#txFilter').value;
  const instFilter = $<HTMLSelectElement>('#txInstFilter').value;
  const txs = data.transactions
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !filter || t.accountId === filter || t.toAccountId === filter)
    .filter(({ t }) => !instFilter || t.instrumentId === instFilter)
    .sort((a, b) => b.t.date.localeCompare(a.t.date) || b.i - a.i)
    .map(x => x.t);
  const warned = new Map(ledger.warnings.map(w => [w.txId, w.message]));
  const rows = txs.map(t => {
    const w = warned.get(t.id);
    const total = t.type === 'buy' || t.type === 'sell' ? (t.quantity ?? 0) * (t.price ?? 0) : t.amount;
    const cb = h('input', { type: 'checkbox', 'aria-label': `Selectează tranzacția din ${fmtDate(t.date)}` }) as HTMLInputElement;
    cb.checked = selected.has(t.id);
    cb.addEventListener('change', () => { if (cb.checked) selected.add(t.id); else selected.delete(t.id); renderBulk(); });
    return h('tr', {},
      h('td', {}, cb),
      td(fmtDate(t.date)),
      td(h('span', {}, TX_TYPE_LABEL[t.type], w ? h('span', { class: 'pf-tag pf-tag--warn', title: w }, ' ! ') : null)),
      td(t.type === 'transfer' ? `${accName(t.accountId)} → ${accName(t.toAccountId)}` : accName(t.accountId)),
      td(t.instrumentId ? instName(t.instrumentId) : ''),
      num(qty(t.quantity)), num(t.price !== undefined ? money(t.price) : ''), num(money(total, t.currency)),
      num(t.fees ? money(t.fees) : ''), num(t.withheldTax ? money(t.withheldTax) : ''),
      h('td', { class: 'pf-note' }, t.note ?? ''),
      actionButtons(() => editTx(t), () => deleteTx(t), `tranzacția din ${fmtDate(t.date)}`),
    );
  });
  shownTxIds = txs.map(t => t.id);
  renderBulk();
  table($('#txTable'),
    ['', 'Data', 'Tip', 'Cont', 'Instrument', ['Cant.', 'num'], ['Preț', 'num'], ['Total', 'num'], ['Comision', 'num'], ['Impozit', 'num'], 'Notă', ''],
    rows, data.accounts.length ? 'Nicio tranzacție încă.' : 'Adaugă întâi un cont (tab-ul „Conturi & instrumente”).');
}

// ─── Bulk changes on selected transactions ───

const selected = new Set<string>();
let shownTxIds: string[] = [];

function renderBulk() {
  for (const id of [...selected]) if (!data.transactions.some(t => t.id === id)) selected.delete(id);
  $('#txBulk').hidden = selected.size === 0;
  $('#txSelCount').textContent = `${selected.size} ${selected.size === 1 ? 'selectată' : 'selectate'}`;
}

async function bulkCurrency() {
  const cur = $<HTMLSelectElement>('#bulkCurrency').value as Currency;
  const n = data.transactions.filter(t => selected.has(t.id) && t.currency !== cur).length;
  if (!n) { toast(`Toate tranzacțiile selectate sunt deja în ${cur}.`); return; }
  if (!confirm(`Schimbi moneda în ${cur} la ${n} tranzacții? Sumele rămân aceleași; se schimbă doar moneda în care sunt citite.`)) return;
  // The instruments of these transactions usually have the same wrong currency: offer to fix them too
  const instIds = [...new Set(data.transactions.filter(t => selected.has(t.id) && t.instrumentId).map(t => t.instrumentId!))];
  const wrong = data.instruments.filter(i => instIds.includes(i.id) && i.currency !== cur);
  const fixInst = wrong.length > 0 && confirm(`Schimbi în ${cur} și moneda ${wrong.length === 1 ? `instrumentului „${wrong[0].name}”` : `celor ${wrong.length} instrumente`}? (Recomandat: prețurile și pozițiile se calculează în moneda instrumentului.)`);
  if (await commit(d => {
    setTransactionsCurrency(d, selected, cur);
    if (fixInst) for (const i of d.instruments) if (wrong.some(w => w.id === i.id)) i.currency = cur;
  }, fixInst ? `Moneda a fost schimbată la ${n} tranzacții și ${wrong.length} instrumente.` : `Moneda a fost schimbată la ${n} tranzacții.`)) selected.clear();
  renderAll();
}

async function bulkAccount() {
  const acc = $<HTMLSelectElement>('#bulkAccount').value;
  if (!acc) return;
  const n = data.transactions.filter(t => selected.has(t.id) && t.accountId !== acc).length;
  if (!n) { toast('Tranzacțiile selectate sunt deja în contul ales.'); return; }
  if (!confirm(`Muți ${n} tranzacții în contul „${accName(acc)}”?`)) return;
  if (await commit(d => { for (const t of d.transactions) if (selected.has(t.id)) t.accountId = acc; }, `${n} tranzacții au fost mutate.`)) selected.clear();
  renderAll();
}

async function bulkDelete() {
  const n = selected.size;
  if (!n || !confirm(`Ștergi ${n} tranzacții? Se face automat o copie de rezervă înainte (o poți restaura din „Date și copii”).`)) return;
  if (await commit(d => { d.transactions = d.transactions.filter(t => !selected.has(t.id)); }, `${n} tranzacții au fost șterse.`)) selected.clear();
  renderAll();
}

function editTx(t: Transaction) {
  setForm($<HTMLFormElement>('#txForm'), { ...t });
  updateTxFields();
}

async function deleteTx(t: Transaction) {
  if (!confirm(`Ștergi tranzacția ${TX_TYPE_LABEL[t.type]} din ${fmtDate(t.date)}?`)) return;
  await commit(d => { d.transactions = d.transactions.filter(x => x.id !== t.id); }, 'Tranzacția a fost ștearsă.');
}

async function submitTx(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['date', 'accountId'])) return;
  const fd = new FormData(form);
  const type = fd.get('type') as TxType;
  const visible = (n: string) => !(form.elements.namedItem(n) as HTMLElement).closest('label')?.hidden;
  const nums = readNums(form, ['quantity', 'price', 'amount', 'fees', 'withheldTax']);
  if (!nums) return;
  const pick = (n: string) => (visible(n) ? nums[n] : undefined);
  const t: Transaction = clean({
    id: text(fd, 'id') ?? newId(),
    date: String(fd.get('date')),
    type,
    accountId: String(fd.get('accountId')),
    instrumentId: visible('instrumentId') ? text(fd, 'instrumentId') : undefined,
    quantity: pick('quantity'),
    price: pick('price'),
    amount: pick('amount'),
    currency: fd.get('currency') as Currency,
    fees: nums.fees || undefined,
    withheldTax: pick('withheldTax') || undefined,
    toAccountId: visible('toAccountId') ? text(fd, 'toAccountId') : undefined,
    note: text(fd, 'note'),
  });
  const problem = checkTransaction(t);
  if (problem) { toast(problem, 'err'); return; }
  const editing = data.transactions.some(x => x.id === t.id);
  const ok = await commit(d => {
    const i = d.transactions.findIndex(x => x.id === t.id);
    if (i >= 0) d.transactions[i] = t; else d.transactions.push(t);
  }, editing ? 'Tranzacția a fost actualizată.' : 'Tranzacția a fost adăugată.');
  if (ok) {
    const keep = { date: t.date, type: t.type, accountId: t.accountId, currency: t.currency };
    form.reset();
    setFormQuiet(form, keep);
    updateTxFields();
  }
}

/** Like setForm but without scrolling. */
function setFormQuiet(form: HTMLFormElement, values: Record<string, string>) {
  for (const [k, v] of Object.entries(values)) {
    const f = form.elements.namedItem(k) as HTMLInputElement | null;
    if (f) f.value = v;
  }
}

function downloadCsv() {
  const blob = new Blob([transactionsCsv(data)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `tranzactii-${todayIso()}.csv` }) as HTMLAnchorElement;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ─── Accounts & instruments ───

function renderAccounts() {
  const rows = data.accounts.map(a => h('tr', {},
    td(a.name), td(ACCOUNT_TYPE_LABEL[a.type]), td(a.institution ?? ''), td(a.currency),
    td(a.closed ? h('span', { class: 'pf-tag' }, 'închis') : ''), h('td', { class: 'pf-note' }, a.notes ?? ''),
    actionButtons(() => setForm($<HTMLFormElement>('#accountForm'), { ...a }), () => deleteAccount(a), `contul ${a.name}`),
  ));
  table($('#accountTable'), ['Nume', 'Tip', 'Instituție', 'Moneda', 'Status', 'Note', ''], rows, 'Niciun cont. Adaugă primul cont mai sus.');
}

async function deleteAccount(a: Account) {
  const used = data.transactions.some(t => t.accountId === a.id || t.toAccountId === a.id) || (data.pensionValues ?? []).some(v => v.accountId === a.id);
  if (used) { toast('Contul are tranzacții sau valori de pensie. Șterge-le întâi sau marchează contul ca închis.', 'err'); return; }
  if (!confirm(`Ștergi contul „${a.name}”?`)) return;
  await commit(d => { d.accounts = d.accounts.filter(x => x.id !== a.id); }, 'Contul a fost șters.');
}

async function submitAccount(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['name'])) return;
  const fd = new FormData(form);
  const a: Account = clean({
    id: text(fd, 'id') ?? newId(), name: text(fd, 'name')!, type: fd.get('type') as AccountType,
    institution: text(fd, 'institution'), currency: fd.get('currency') as Currency, notes: text(fd, 'notes'),
    closed: fd.get('closed') ? true : undefined,
  });
  const ok = await commit(d => {
    const i = d.accounts.findIndex(x => x.id === a.id);
    if (i >= 0) d.accounts[i] = a; else d.accounts.push(a);
  }, 'Contul a fost salvat.');
  if (ok) form.reset();
}

function renderInstruments() {
  const rows = [...data.instruments].sort((a, b) => a.name.localeCompare(b.name, 'ro')).map(i => h('tr', {},
    td(i.name), td(i.ticker ?? ''), td(i.isin ?? ''), td(ASSET_CLASS_LABEL[i.assetClass]), td(REGION_LABEL[i.region]), td(i.currency),
    td(i.distribution === 'accumulating' ? 'Acumulare' : i.distribution === 'distributing' ? 'Distribuție' : ''),
    td(i.maturity ? fmtDate(i.maturity) : ''), num(i.coupon !== undefined ? pct(i.coupon) : ''),
    actionButtons(() => setForm($<HTMLFormElement>('#instrumentForm'), { ...i, coupon: i.coupon !== undefined ? +(i.coupon * 100).toFixed(6) : undefined }), () => deleteInstrument(i), `instrumentul ${i.name}`),
  ));
  table($('#instrumentTable'), ['Nume', 'Ticker', 'ISIN', 'Clasă', 'Regiune', 'Moneda', 'Tip', 'Scadență', ['Cupon', 'num'], ''], rows, 'Niciun instrument încă.');
}

async function deleteInstrument(i: Instrument) {
  const used = data.transactions.some(t => t.instrumentId === i.id) || data.targets.some(t => t.instrumentId === i.id) || (data.prices ?? []).some(p => p.instrumentId === i.id);
  if (used) { toast('Instrumentul e folosit în tranzacții, prețuri sau în țintă. Șterge-le întâi.', 'err'); return; }
  if (!confirm(`Ștergi instrumentul „${i.name}”?`)) return;
  await commit(d => { d.instruments = d.instruments.filter(x => x.id !== i.id); }, 'Instrumentul a fost șters.');
}

async function submitInstrument(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['name'])) return;
  const fd = new FormData(form);
  const nums = readNums(form, ['coupon', 'faceValue']);
  if (!nums) return;
  const i: Instrument = clean({
    id: text(fd, 'id') ?? newId(), name: text(fd, 'name')!, ticker: text(fd, 'ticker'), isin: text(fd, 'isin')?.toUpperCase(),
    assetClass: fd.get('assetClass') as AssetClass, region: fd.get('region') as Region, currency: fd.get('currency') as Currency,
    distribution: (text(fd, 'distribution') as Instrument['distribution']) ?? undefined, priceSource: text(fd, 'priceSource'),
    coupon: nums.coupon !== undefined ? nums.coupon / 100 : undefined, maturity: text(fd, 'maturity'), faceValue: nums.faceValue,
  });
  const other = data.transactions.filter(t => t.instrumentId === i.id && t.currency !== i.currency);
  const sync = other.length > 0 && confirm(`${other.length} tranzacții ale acestui instrument sunt în altă monedă decât ${i.currency}. Le schimbi și pe ele în ${i.currency}? (Sumele rămân aceleași.)`);
  const ok = await commit(d => {
    const k = d.instruments.findIndex(x => x.id === i.id);
    if (k >= 0) d.instruments[k] = i; else d.instruments.push(i);
    if (sync) setTransactionsCurrency(d, new Set(other.map(t => t.id)), i.currency);
  }, sync ? `Instrumentul și ${other.length} tranzacții au fost actualizate.` : 'Instrumentul a fost salvat.');
  if (ok) form.reset();
}

// ─── FX + prices ───

function renderFx() {
  const rates = [...(data.fxRates ?? [])].map((r, i) => ({ r, i })).sort((a, b) => b.r.date.localeCompare(a.r.date) || a.r.currency.localeCompare(b.r.currency));
  table($('#fxTable'), ['Data', 'Moneda', ['Lei / unitate', 'num'], 'Notă', ''],
    rates.slice(0, 300).map(({ r }) => h('tr', {}, td(fmtDate(r.date)), td(r.currency), num(nf(4, 4).format(r.ron)), h('td', { class: 'pf-note' }, r.note ?? ''),
      actionButtons(null, () => { void commit(d => { d.fxRates = (d.fxRates ?? []).filter(x => !(x.date === r.date && x.currency === r.currency)); }, 'Cursul a fost șters.'); }, `cursul ${r.currency} din ${fmtDate(r.date)}`))),
    'Niciun curs introdus.');

  const bnr = latestFx(fxDocs);
  $('#bnrInfo').textContent = bnr
    ? `Ultimul curs BNR (${fmtDate(bnr.date)}): ${Object.entries(bnr.rates).map(([c, r]) => `${c} ${nf(4, 4).format(r ?? 0)}`).join(' · ')}`
    : 'Încă nu există cursuri BNR salvate. Se iau automat în zilele lucrătoare sau cu „Actualizează acum” din Panou.';

  // Manual corrections live in the price store; prices in data.json are older entries kept as a fallback
  const store = manualPriceRows(priceDocs).map(p => h('tr', {}, td(fmtDate(p.date)), td(instName(p.instrumentId)), num(money(p.close, p.currency)), h('td', { class: 'pf-note' }, ''),
    actionButtons(null, () => { void removeStorePrice(p.instrumentId, p.date, p.currency); }, `prețul din ${fmtDate(p.date)}`)));
  const legacy = [...(data.prices ?? [])].sort((a, b) => b.date.localeCompare(a.date)).map(p => h('tr', {}, td(fmtDate(p.date)), td(instName(p.instrumentId)), num(money(p.price, instById(p.instrumentId)?.currency)), h('td', { class: 'pf-note' }, `${p.note ? `${p.note} · ` : ''}introdus înainte de prețurile automate`),
    actionButtons(null, () => { void commit(d => { d.prices = (d.prices ?? []).filter(x => !(x.date === p.date && x.instrumentId === p.instrumentId)); }, 'Prețul a fost șters.'); }, `prețul din ${fmtDate(p.date)}`)));
  table($('#priceTable'), ['Data', 'Instrument', ['Preț', 'num'], 'Notă', ''], [...store, ...legacy].slice(0, 300), 'Nicio corecție manuală.');
}

async function submitFx(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['date', 'ron'])) return;
  const nums = readNums(form, ['ron']);
  if (!nums || !(nums.ron! > 0)) { toast('Cursul trebuie să fie un număr pozitiv.', 'err'); return; }
  const fd = new FormData(form);
  const r = clean({ date: String(fd.get('date')), currency: fd.get('currency') as Currency, ron: nums.ron!, note: text(fd, 'note') });
  const ok = await commit(d => {
    const list = (d.fxRates ?? []).filter(x => !(x.date === r.date && x.currency === r.currency));
    list.push(r);
    d.fxRates = list;
  }, 'Cursul a fost salvat.');
  if (ok) (form.elements.namedItem('ron') as HTMLInputElement).value = '';
}

/** Manual prices go to the same store as the automatic ones (the daily update never overwrites a manual entry). */
async function submitPrice(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['instrumentId', 'date', 'price'])) return;
  const nums = readNums(form, ['price']);
  if (!nums || !(nums.price! > 0)) { toast('Prețul trebuie să fie un număr pozitiv.', 'err'); return; }
  const fd = new FormData(form);
  const inst = instById(String(fd.get('instrumentId')));
  if (!inst) { toast('Alege un instrument.', 'err'); return; }
  try {
    await setManualPrice({ instrumentId: inst.id, date: String(fd.get('date')), close: nums.price!, currency: inst.currency });
    await refreshMarket(true);
    toast('Prețul a fost salvat.');
    (form.elements.namedItem('price') as HTMLInputElement).value = '';
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

async function removeStorePrice(instrumentId: string, date: string, currency: Currency) {
  if (!confirm('Ștergi prețul introdus manual? La următoarea actualizare se folosește prețul automat, dacă există.')) return;
  try {
    await setManualPrice({ instrumentId, date, close: null, currency });
    await refreshMarket(true);
    toast('Prețul a fost șters.');
  } catch (e) {
    toast((e as Error).message, 'err');
  }
}

// ─── Pensions ───

function renderPensions() {
  const vals = [...(data.pensionValues ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  table($('#pensionTable'), ['Data', 'Cont', ['Valoare', 'num'], 'Notă', ''],
    vals.map(v => {
      const acc = data.accounts.find(a => a.id === v.accountId);
      return h('tr', {}, td(fmtDate(v.date)), td(acc?.name ?? '—'), num(money(v.value, acc?.currency)), h('td', { class: 'pf-note' }, v.note ?? ''),
        actionButtons(() => setForm($<HTMLFormElement>('#pensionForm'), { ...v }), () => { if (confirm('Ștergi valoarea?')) void commit(d => { d.pensionValues = (d.pensionValues ?? []).filter(x => x.id !== v.id); }, 'Valoarea a fost ștearsă.'); }, `valoarea din ${fmtDate(v.date)}`));
    }),
    data.accounts.some(a => a.type === 'pillar2' || a.type === 'pillar3') ? 'Nicio valoare introdusă.' : 'Adaugă întâi un cont de tip Pilon 2 sau Pilon 3.');
}

async function submitPension(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['accountId', 'date', 'value'])) return;
  const nums = readNums(form, ['value']);
  if (!nums || !(nums.value! >= 0)) return;
  const fd = new FormData(form);
  const v = clean({ id: text(fd, 'id') ?? newId(), accountId: String(fd.get('accountId')), date: String(fd.get('date')), value: nums.value!, note: text(fd, 'note') });
  const ok = await commit(d => {
    const list = d.pensionValues ?? [];
    const i = list.findIndex(x => x.id === v.id);
    if (i >= 0) list[i] = v; else list.push(v);
    d.pensionValues = list;
  }, 'Valoarea a fost salvată.');
  if (ok) form.reset();
}

// ─── Allocation: targets, drift, rebalance ───

function scopeHoldings(): Holding[] {
  const incP = $<HTMLInputElement>('#incPension').checked;
  const incC = $<HTMLInputElement>('#incCash').checked;
  return valuation.holdings.filter(x => (incP || x.kind !== 'pension') && (incC || x.kind !== 'cash') && (x.valueEur ?? 0) > 0);
}

const DEFAULT_BAND = 0.05;

function renderTargets() {
  const sum = data.targets.reduce((s, t) => s + t.weight, 0);
  const sumEl = $('#targetSum');
  sumEl.textContent = data.targets.length ? `Total ponderi: ${pct(sum)}${Math.abs(sum - 1) > 0.0005 ? ' — trebuie să fie 100%.' : ' ✓'}` : '';
  sumEl.className = data.targets.length && Math.abs(sum - 1) > 0.0005 ? 'pf-neg' : 'inv-muted';
  const rows = data.targets.map(t => h('tr', {},
    td(t.label), td(ASSET_CLASS_LABEL[t.assetClass]), td(t.region ? REGION_LABEL[t.region] : '—'), td(t.instrumentId ? instName(t.instrumentId) : '—'),
    num(pct(t.weight)), num(`± ${NF1.format((t.band ?? DEFAULT_BAND) * 100)} pp`),
    actionButtons(() => setForm($<HTMLFormElement>('#targetForm'), { ...t, weight: +(t.weight * 100).toFixed(4), band: t.band !== undefined ? +(t.band * 100).toFixed(4) : undefined }),
      () => { if (confirm(`Ștergi rândul „${t.label}”?`)) void commit(d => { d.targets = d.targets.filter(x => x.id !== t.id); }, 'Rândul a fost șters.'); }, `rândul ${t.label}`),
  ));
  table($('#targetTable'), ['Denumire', 'Clasă', 'Regiune', 'Instrument', ['Pondere', 'num'], ['Bandă', 'num'], ''], rows, 'Nu ai definit încă o țintă. Adaugă rândurile tale mai sus.');
}

async function submitTarget(ev: SubmitEvent) {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  if (!required(form, ['label', 'weight'])) return;
  const nums = readNums(form, ['weight', 'band']);
  if (!nums) return;
  if (!(nums.weight! > 0 && nums.weight! <= 100)) { toast('Ponderea e un procent între 0 și 100.', 'err'); return; }
  const fd = new FormData(form);
  const t: TargetAllocation = clean({
    id: text(fd, 'id') ?? newId(), label: text(fd, 'label')!, assetClass: fd.get('assetClass') as AssetClass,
    region: (text(fd, 'region') as Region | undefined), instrumentId: text(fd, 'instrumentId'),
    weight: nums.weight! / 100, band: nums.band !== undefined ? Math.abs(nums.band) / 100 : undefined,
  });
  const ok = await commit(d => {
    const i = d.targets.findIndex(x => x.id === t.id);
    if (i >= 0) d.targets[i] = t; else d.targets.push(t);
  }, 'Ținta a fost salvată.');
  if (ok) form.reset();
}

function renderDrift() {
  const d = computeDrift(scopeHoldings(), data.targets, DEFAULT_BAND);
  const rows = d.rows.map(r => h('tr', {},
    td(r.target.label), num(money0(r.value, '€')), num(pct(r.actualWeight)), num(pct(r.target.weight)), num(pp(r.diff), signClass(r.status === 'ok' ? 0 : -1)),
    td(h('span', { class: `pf-tag ${r.status === 'ok' ? 'pf-tag--ok' : 'pf-tag--warn'}` }, r.status === 'ok' ? 'în bandă' : r.status === 'over' ? 'peste bandă' : 'sub bandă')),
  ));
  table($('#driftTable'), ['Rând țintă', ['Valoare', 'num'], ['Actual', 'num'], ['Țintă', 'num'], ['Abatere', 'num'], 'Status'], rows,
    'Definește ținta de alocare (mai jos) ca să vezi abaterile.',
    d.unmatched > 0 ? h('tr', {}, td('În afara țintei (nu intră în ponderi)'), num(money0(d.unmatched, '€')), td(''), td(''), td(''), td('')) : undefined);
  return d;
}

const exposureLabel = (by: 'currency' | 'region', k: string) => (by === 'region' ? REGION_LABEL[k as Region] ?? k : k);

function renderExposure() {
  for (const by of ['currency', 'region'] as const) {
    const rows = exposureBy(scopeHoldings(), by).map(r => h('tr', {}, td(exposureLabel(by, r.key)), num(money0(r.valueEur, '€')), num(pct(r.share))));
    table($(by === 'currency' ? '#currencyTable' : '#regionTable'), [by === 'currency' ? 'Monedă' : 'Regiune', ['Valoare', 'num'], ['Pondere', 'num']], rows, 'Nicio poziție cu valoare.');
  }
}

function exposureOption(by: 'currency' | 'region') {
  return (t: ChartTheme): EChartsCoreOption => {
    const rows = [...exposureBy(scopeHoldings(), by)].reverse();
    return {
      tooltip: {
        ...tooltipBase(t), trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (ps: { dataIndex: number }[]) => {
          const r = rows[ps[0]?.dataIndex ?? 0];
          return r ? `${esc(exposureLabel(by, r.key))}: ${money0(r.valueEur, '€')} (${pct(r.share)})` : '';
        },
      },
      grid: { left: 8, right: 24, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', splitNumber: 4, max: 100, ...axisStyle(t), axisLabel: { color: t.muted, formatter: '{value}%' } },
      yAxis: { type: 'category', data: rows.map(r => exposureLabel(by, r.key)), ...axisStyle(t), splitLine: { show: false } },
      series: [{ type: 'bar', barWidth: 16, data: rows.map((r, i) => ({ value: +(r.share * 100).toFixed(2), itemStyle: { color: t.series[(rows.length - 1 - i) % t.series.length], borderRadius: 3 } })) }],
      graphic: rows.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Nicio poziție', fill: t.muted, fontSize: 14 } }],
    };
  };
}

function renderRebalance() {
  const form = $<HTMLFormElement>('#rebForm');
  const amount = parseNum(new FormData(form).get('amount'));
  const el = $('#rebTable');
  if (!amount || !(amount > 0)) { el.replaceChildren(); return; }
  if (!data.targets.length) { table(el, ['Rând țintă'], [], 'Definește întâi ținta de alocare.'); return; }
  const d = computeDrift(scopeHoldings(), data.targets, DEFAULT_BAND);
  const buys = rebalanceWithContribution(d.rows.map(r => ({ id: r.target.id, weight: r.target.weight, value: r.value })), amount);
  const newTotal = d.total + amount;
  const rows = d.rows.map(r => {
    const buy = buys.get(r.target.id) ?? 0;
    const inst = r.target.instrumentId ? instById(r.target.instrumentId) : undefined;
    let units = '';
    if (inst && buy > 0) {
      const q = prices.price(inst.id, asOf);
      const rate = fx.rate(inst.currency, asOf), eur = fx.rate('EUR', asOf);
      if (q && q.price > 0 && rate && eur) units = `≈ ${NF2.format((buy * eur.ron) / rate.ron / q.price)} unități`;
    }
    return h('tr', {}, td(r.target.label), num(money0(buy, '€'), buy > 0 ? 'pf-pos' : ''), td(units),
      num(pct(r.actualWeight)), num(newTotal ? pct((r.value + buy) / newTotal) : '—'), num(pct(r.target.weight)));
  });
  table(el, ['Rând țintă', ['Cumpără', 'num'], 'Cantitate', ['Acum', 'num'], ['După', 'num'], ['Țintă', 'num']], rows, '');
}

let taxRulesDoc: TaxRules | null | undefined;

/** Buy-and-sell rebalancing to the target, with the Romanian tax of the sales. Nothing is saved. */
async function renderFullRebalance(ev?: SubmitEvent) {
  ev?.preventDefault();
  const form = $<HTMLFormElement>('#fullRebForm');
  const extra = parseNum(new FormData(form).get('amount')) ?? 0;
  const warn: string[] = [];
  if (!data.targets.length) { table($('#fullRebRows'), ['Rând țintă'], [], 'Definește întâi ținta de alocare.'); return; }
  if (Number.isNaN(extra) || extra < 0) { toast('Suma trebuie să fie un număr pozitiv.', 'err'); return; }
  const plan = fullRebalance(scopeHoldings(), data.targets, extra, fx, asOf);
  // Tax rules load once, the first time this is used
  if (taxRulesDoc === undefined) {
    try { const t = await loadDoc('tax-rules'); taxRulesDoc = t.exists ? t.doc : null; } catch { taxRulesDoc = null; }
  }
  const year = Number(todayIso().slice(0, 4));
  const r = taxRulesDoc ? rulesFor(taxRulesDoc, year) : null;
  let taxRon: number | null = null, cassRon = 0;
  if (r && plan.sells.length) {
    const ty = taxResults(data, taxRulesDoc!, fxDocs, fx, year).get(year);
    const t = withdrawalTax(r.set, year, plan.sells, data.accounts, ty?.aggregates, ty?.carryIn);
    taxRon = t.estimate.total; cassRon = t.estimate.cassDelta;
    if (t.missing) warn.push(`${t.missing} vânzări fără curs RON, lăsate în afara impozitului.`);
    if (!r.exact) warn.push(`Se folosesc parametrii fiscali din ${r.set.year}.`);
    if (unconfirmedParams(r.set).length) warn.push('Parametrii fiscali nu sunt toți confirmați (pagina Taxe).');
    if (plan.sells.some(l => data.accounts.find(a => a.id === l.accountId)?.type === 'ro_broker')) warn.push('La brokerul RO se presupune deținere peste un an (cota mică reținută la sursă).');
  } else if (plan.sells.length) warn.push('Nu există parametri fiscali: impozitul vânzărilor nu se poate estima (pagina Taxe).');
  if (plan.unmatchedEur > 0.5) warn.push(`${money0(plan.unmatchedEur, '€')} nu se potrivesc cu niciun rând al țintei și rămân neatinse.`);
  const gainEur = plan.sells.reduce((s, l) => { const q = fx.rate(l.currency, asOf), e = fx.rate('EUR', asOf); return q && e ? s + (l.gain * q.ron) / e.ron : s; }, 0);
  const eurRate = fx.rate('EUR', asOf);
  const stat = (label: string, v: string, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, v));
  const stats = $('#fullRebStats');
  stats.hidden = false;
  stats.replaceChildren(
    stat('De vândut', money0(plan.soldEur, '€')),
    stat('De cumpărat', money0(plan.boughtEur, '€')),
    stat('Câștig realizat din vânzări', money0(gainEur, '€'), signClass(gainEur)),
    stat('Impozit + CASS estimate', taxRon === null ? (plan.sells.length ? 'necunoscut' : '0') : `${money0(taxRon, 'lei')}${eurRate ? ` (≈ ${money0(taxRon / eurRate.ron, '€')})` : ''}`),
    stat('din care CASS în plus', money0(cassRon, 'lei')),
  );
  const box = $('#fullRebWarn');
  box.replaceChildren(...warn.map(w => h('li', {}, w)));
  box.hidden = !warn.length;
  table($('#fullRebRows'), ['Rând țintă', ['Acum', 'num'], ['Țintă', 'num'], ['De mutat', 'num']],
    plan.rows.map(x => h('tr', {}, td(x.target.label), num(money0(x.valueEur, '€')), num(money0(x.targetEur, '€')),
      num(`${x.deltaEur >= 0 ? '+' : '−'}${money0(Math.abs(x.deltaEur), '€')}`, x.deltaEur >= 0 ? 'pf-pos' : 'pf-neg'))), '');
  table($('#fullRebTrades'), ['Ce', 'Instrument', 'Cont', ['Cantitate', 'num'], ['Sumă', 'num'], ['Câștig', 'num']], [
    ...plan.sells.map(l => h('tr', {}, td('Vinde'), td(instName(l.instrumentId)), td(accName(l.accountId)), num(qty(l.quantity)), num(money0(l.valueEur, '€')), num(money(l.gain, l.currency), signClass(l.gain)))),
    ...plan.buys.map(b => h('tr', {}, td('Cumpără'), td(b.instrumentId ? instName(b.instrumentId) : `${b.label} (alege instrumentul)`), td(''), td(''), num(money0(b.amountEur, '€')), td(''))),
  ], 'Ești deja la țintă.');
}

// ─── Charts (mounted when their tab is first shown) ───

type Mounted = { update: () => void };
const charts = new Map<string, Mounted>();

const hierLabel: Record<number, (n: string) => string> = {
  0: n => ASSET_CLASS_LABEL[n as AssetClass] ?? n,
  1: n => REGION_LABEL[n as Region] ?? n,
};
const tooltipBase = (t: ChartTheme) => ({ backgroundColor: t.bg, borderColor: t.border, textStyle: { color: t.text, fontFamily: t.font } });

function sunburstOption(t: ChartTheme): EChartsCoreOption {
  const leafLabel = (x: Holding) => x.instrumentId ? (instById(x.instrumentId)?.ticker || instById(x.instrumentId)?.name || '?') : x.kind === 'cash' ? `Cash ${x.currency}` : accName(x.accountId);
  const tree = allocationTree(scopeHoldings(), leafLabel);
  const total = tree.reduce((s, n) => s + n.value, 0);
  const named = tree.map((c, i) => ({
    name: hierLabel[0](c.name), value: c.value, itemStyle: { color: t.series[i % t.series.length] },
    children: c.children!.map(r => ({ name: hierLabel[1](r.name), value: r.value, children: r.children })),
  }));
  return {
    tooltip: { ...tooltipBase(t), trigger: 'item', formatter: (p: { name: string; value: number }) => `${esc(p.name)}: ${money0(p.value, '€')} (${total ? pct(p.value / total) : '—'})` },
    legend: { show: false },
    series: [{
      type: 'sunburst', data: named, radius: ['14%', '95%'], sort: undefined, nodeClick: 'rootToNode',
      itemStyle: { borderColor: t.bg, borderWidth: 2 },
      label: { color: t.text, fontSize: 11, minAngle: 14, overflow: 'truncate', rotate: 'radial' },
      levels: [
        {},
        { r0: '14%', r: '44%', label: { rotate: 'tangential', fontWeight: 600, minAngle: 24, width: 90, overflow: 'truncate', color: t.bg } },
        { r0: '44%', r: '60%', itemStyle: { opacity: 0.8 }, label: { show: false } },
        { r0: '60%', r: '95%', itemStyle: { opacity: 0.6 }, label: { rotate: 'radial', width: 72, overflow: 'truncate' } },
      ],
    }],
    graphic: total ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Nicio poziție', fill: t.muted, fontSize: 14 } }],
  };
}

function driftOption(t: ChartTheme): EChartsCoreOption {
  const d = computeDrift(scopeHoldings(), data.targets, DEFAULT_BAND);
  const rows = [...d.rows].reverse();
  const cats = rows.map(r => r.target.label);
  const lo = rows.map(r => Math.max(0, r.target.weight - (r.target.band ?? DEFAULT_BAND)) * 100);
  const width = rows.map((r, i) => Math.min(100, (r.target.weight + (r.target.band ?? DEFAULT_BAND)) * 100) - lo[i]);
  return {
    legend: { top: 0, textStyle: { color: t.muted }, data: ['Actual', 'Țintă', 'Bandă'] },
    tooltip: {
      ...tooltipBase(t), trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (ps: { dataIndex: number }[]) => {
        const r = rows[ps[0]?.dataIndex ?? 0];
        if (!r) return '';
        return `${esc(r.target.label)}<br/>Actual: ${pct(r.actualWeight)}<br/>Țintă: ${pct(r.target.weight)} ± ${NF1.format((r.target.band ?? DEFAULT_BAND) * 100)} pp`;
      },
    },
    grid: { left: 8, right: 24, top: 36, bottom: 8, containLabel: true },
    xAxis: { type: 'value', splitNumber: 4, max: (v: { max: number }) => Math.min(100, Math.ceil((v.max + 5) / 10) * 10), ...axisStyle(t), axisLabel: { color: t.muted, formatter: '{value}%' } },
    yAxis: { type: 'category', data: cats, ...axisStyle(t), splitLine: { show: false } },
    series: [
      {
        name: 'Actual', type: 'bar', barWidth: 16, z: 2,
        data: rows.map(r => ({ value: +(r.actualWeight * 100).toFixed(2), itemStyle: { color: r.status === 'ok' ? t.series[0] : t.warn, borderRadius: 3 } })),
      },
      { name: 'bandLo', type: 'bar', stack: 'band', data: lo, barWidth: 16, barGap: '-100%', itemStyle: { color: 'transparent' }, silent: true, z: 3 },
      { name: 'Bandă', type: 'bar', stack: 'band', data: width, barWidth: 16, itemStyle: { color: t.series[1], opacity: 0.28, borderColor: t.series[1], borderWidth: 1, borderType: 'dashed' }, silent: true, z: 3 },
      { name: 'Țintă', type: 'scatter', data: rows.map(r => +(r.target.weight * 100).toFixed(2)), symbol: 'diamond', symbolSize: 12, itemStyle: { color: t.text }, z: 4 },
    ],
    graphic: rows.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Nicio țintă definită', fill: t.muted, fontSize: 14 } }],
  };
}

function ladderOption(t: ChartTheme): EChartsCoreOption {
  const rows = bondLadder(data, ledger, fx, asOf);
  const years = [...new Set(rows.map(r => r.maturity.slice(0, 4)))].sort();
  const allYears: string[] = [];
  if (years.length) for (let y = +years[0]; y <= +years[years.length - 1]; y++) allYears.push(String(y));
  const byInst = new Map<string, number[]>();
  for (const r of rows) {
    const arr = byInst.get(r.instrumentId) ?? allYears.map(() => 0);
    arr[allYears.indexOf(r.maturity.slice(0, 4))] += r.faceRon ?? 0;
    byInst.set(r.instrumentId, arr);
  }
  return {
    tooltip: { ...tooltipBase(t), trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => money0(Number(v), 'lei') },
    xAxis: { type: 'category', data: allYears, ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: (v: number) => `${NF0.format(v / 1000)}k` } },
    series: [...byInst].map(([id, arr]) => ({ name: instById(id)?.name ?? id, type: 'bar', stack: 'face', data: arr, barMaxWidth: 42, emphasis: { focus: 'series' } })),
    graphic: rows.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Niciun titlu de stat cu scadență', fill: t.muted, fontSize: 14 } }],
  };
}

function pensionOption(t: ChartTheme): EChartsCoreOption {
  const accs = data.accounts.filter(a => a.type === 'pillar2' || a.type === 'pillar3');
  const series = accs.map(a => ({
    name: a.name, type: 'line', showSymbol: true, symbolSize: 6,
    data: (data.pensionValues ?? []).filter(v => v.accountId === a.id).sort((x, y) => x.date.localeCompare(y.date)).map(v => [v.date, v.value]),
  })).filter(s => s.data.length);
  return {
    tooltip: { ...tooltipBase(t), trigger: 'axis', valueFormatter: (v: unknown) => money0(Number(v)) },
    xAxis: { type: 'time', ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: (v: number) => `${NF0.format(v / 1000)}k` } },
    series,
    graphic: series.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Nicio valoare introdusă', fill: t.muted, fontSize: 14 } }],
  };
}

function historyOption(t: ChartTheme): EChartsCoreOption {
  const hist = buildHistory(data, { fx, prices }, todayIso());
  const pts = hist?.points ?? [];
  const flows = hist?.flows ?? [];
  let k = 0, invested = 0;
  const inv = pts.map(p => { while (k < flows.length && flows[k].date <= p.date) invested += flows[k++].amount; return Math.round(invested); });
  const series: Record<string, unknown>[] = [
    { name: 'Valoare portofoliu', type: 'line', data: pts.map(p => Math.round(p.eur)), showSymbol: false, areaStyle: { opacity: 0.12 } },
    { name: 'Bani investiți (net)', type: 'line', data: inv, showSymbol: false, lineStyle: { type: 'dashed' } },
  ];
  // Optional benchmark: the same money flows invested only in the instrument chosen in Rapoarte
  const bm = instById(data.settings.benchmarkInstrumentId);
  const note = $('#benchNote');
  if (!bm) {
    note.replaceChildren('Poți adăuga o linie de comparație „ce-ar fi fost dacă puneam totul într-un singur instrument”: alege instrumentul de referință în ', h('a', { href: '/vault/invest/rapoarte/' }, 'Rapoarte'), '.');
  } else if (pts.length) {
    const label = `Doar ${bm.ticker || bm.name}`;
    const line = benchmarkLine(pts, flows, priceEurOf(bm, { fx, prices }));
    series.push({ name: label, type: 'line', data: line.values.map(v => (v === null ? null : Math.round(v))), showSymbol: false, connectNulls: false, lineStyle: { type: 'dotted', width: 2 } });
    const parts: string[] = [];
    if (line.start === null) parts.push(`${instName(bm.id)} nu are prețuri pentru perioada asta, așa că linia „${label}” lipsește. Prețurile vin din sursa de preț a instrumentului (Panou → Prețuri și cursuri).`);
    else {
      parts.push(`Linia punctată „${label}”: aceleași sume, în aceleași zile, puse doar în ${bm.ticker || bm.name}, la prețul lui în EUR (fără dividendele distribuite; exact pentru un fond cu acumulare).`);
      if (line.seeded) parts.push(`Prețurile lui încep abia din ${fmtDate(line.start)}: linia pornește de acolo, de la valoarea portofoliului din acea lună, apoi primește aceleași depuneri și retrageri.`);
      const last = line.values[line.values.length - 1];
      if (last !== null && last !== undefined) parts.push(`La ${fmtDate(pts[pts.length - 1].date)}: portofoliul ${money0(pts[pts.length - 1].eur, '€')}, doar ${bm.ticker || bm.name} ${money0(last, '€')}.`);
      if (line.depleted) parts.push('Retragerile au depășit la un moment dat valoarea din linia de comparație; acolo a fost oprită la zero.');
    }
    note.replaceChildren(parts.join(' '));
  } else note.replaceChildren('');
  return {
    tooltip: { ...tooltipBase(t), trigger: 'axis', valueFormatter: (v: unknown) => (v === null || v === undefined || v === '-' ? '—' : money0(Number(v), '€')) },
    legend: { top: 0, textStyle: { color: t.muted } },
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    xAxis: { type: 'category', data: pts.map(p => p.date.slice(0, 7)), ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: (v: number) => `${NF0.format(v / 1000)}k` } },
    series,
    graphic: pts.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Nicio tranzacție încă', fill: t.muted, fontSize: 14 } }],
  };
}

const CHART_BUILDERS: Record<string, [string, (t: ChartTheme) => EChartsCoreOption][]> = {
  pozitii: [['historyChart', historyOption]],
  alocare: [['sunburstChart', sunburstOption], ['driftChart', driftOption], ['currencyChart', exposureOption('currency')], ['regionChart', exposureOption('region')]],
  titluri: [['ladderChart', ladderOption], ['bondFlowChart', bondFlowOption]],
  pensii: [['pensionChart', pensionOption]],
};

function ensureCharts(tab: string) {
  for (const [id, build] of CHART_BUILDERS[tab] ?? []) {
    if (charts.has(id)) { charts.get(id)!.update(); continue; }
    charts.set(id, mountChart($(`#${id}`), build));
  }
}
function updateCharts() { for (const c of charts.values()) c.update(); }

// ─── Government bonds: data editor + future cash flows ───

function sellBtn(i: Instrument, held: number) {
  const b = h('button', { type: 'button', class: 'inv-btn' }, 'Vinde anticipat');
  b.addEventListener('click', () => {
    const tr = b.closest('tr')!;
    if (tr.nextElementSibling?.classList.contains('pf-subrow')) { tr.nextElementSibling.remove(); return; }
    tr.after(earlySaleRow(i, held, tr.children.length));
  });
  return b;
}

const govBonds = () => data.instruments.filter(isGovBond).sort((a, b) => (a.maturity ?? '9').localeCompare(b.maturity ?? '9') || a.name.localeCompare(b.name, 'ro'));
const freqOf = (id: string) => data.calendar?.bonds?.find(b => b.instrumentId === id)?.frequency ?? 1;

function renderBondData() {
  const curOpts = (v: string) => ['EUR', 'RON', 'USD', 'GBP', 'CHF'].map(c => h('option', { value: c, selected: c === v }, c));
  const showAll = $<HTMLInputElement>('#bondShowAll').checked;
  const heldOf = (id: string) => ledger.positions.filter(p => p.instrumentId === id).reduce((s, p) => s + p.quantity, 0);
  const rows = govBonds().filter(i => showAll || heldOf(i.id) > 0).map(i => {
    const hint = parseRoBondTicker(i.ticker);
    const held = heldOf(i.id);
    const yearly = i.coupon !== undefined && i.faceValue !== undefined ? held * i.faceValue * i.coupon : null;
    return h('tr', { 'data-bond': i.id },
      td(h('span', {}, i.ticker ?? '', h('br'), h('small', { class: 'inv-muted' }, i.name))),
      num(qty(held)),
      h('td', {}, h('select', { class: 'pf-input', name: 'currency', 'aria-label': `Moneda ${i.name}` }, ...curOpts(i.currency))),
      h('td', {}, h('input', { class: 'pf-input', type: 'date', name: 'maturity', value: i.maturity ?? '', 'aria-label': `Scadența ${i.name}` })),
      h('td', {}, h('input', { class: 'pf-input pf-num', name: 'coupon', inputmode: 'decimal', value: i.coupon !== undefined ? NF2.format(i.coupon * 100) : '', placeholder: '%', 'aria-label': `Cupon % pe an ${i.name}` })),
      h('td', {}, h('input', { class: 'pf-input pf-num', name: 'faceValue', inputmode: 'decimal', value: i.faceValue !== undefined ? String(i.faceValue).replace('.', ',') : '', 'aria-label': `Valoare nominală pe unitate ${i.name}` })),
      h('td', {}, h('select', { class: 'pf-input', name: 'freq', 'aria-label': `Plăți de cupon pe an ${i.name}` },
        ...[1, 2, 4, 12].map(f => h('option', { value: String(f), selected: f === freqOf(i.id) }, String(f))))),
      h('td', { class: 'num', title: 'unități deținute × nominal / unitate × cupon %' },
        yearly !== null ? money(yearly, i.currency) : '—',
        yearly !== null ? h('br') : null,
        yearly !== null ? h('small', { class: 'inv-muted' }, `${qty(held)} × ${money(i.faceValue)} × ${NF2.format(i.coupon! * 100)}%`) : null),
      td(hint ? `${hint.maturityMonth.slice(5)}/${hint.maturityMonth.slice(0, 4)} · ${hint.currency}` : '—'),
      h('td', {}, held > 0 ? sellBtn(i, held) : ''),
    );
  });
  table($('#bondDataTable'), ['Titlu', ['Deții (unități)', 'num'], 'Moneda', 'Scadență', 'Cupon % / an', 'Nominal / unitate', 'Plăți / an', ['Cupon / an (calculat)', 'num'], 'Din ticker', ''], rows,
    'Niciun titlu de stat. Un instrument apare aici dacă are clasa „Titluri de stat” sau un ticker de forma R3202AE.');
  $('#bondSaveBtn').hidden = rows.length === 0;
  $('#bondFillBtn').hidden = rows.length === 0;
}

function renderBondClassWarn() {
  const wrong = data.instruments.filter(i => parseRoBondTicker(i.ticker) && i.assetClass !== 'gov_bond');
  const box = $('#bondClassWarn');
  box.hidden = !wrong.length;
  if (!wrong.length) { box.replaceChildren(); return; }
  const btn = h('button', { type: 'button', class: 'inv-btn inv-btn--primary' }, 'Marchează-le ca titluri de stat');
  btn.addEventListener('click', () => {
    void commit(d => { for (const i of d.instruments) if (wrong.some(w => w.id === i.id)) { i.assetClass = 'gov_bond'; i.region = 'romania'; delete i.priceSource; } },
      `${wrong.length} instrumente au fost marcate ca titluri de stat.`);
  });
  box.replaceChildren(h('li', {}, `${wrong.map(i => i.ticker).join(', ')}: au ticker de titlu de stat, dar clasa e alta. Ca titluri de stat intră corect la alocare (la ținta de obligațiuni), sunt evaluate la nominal fără să mai caute preț, iar dobânzile sunt neimpozabile. `, btn));
}

/** Inline form under a bond row: sell before maturity (creates a normal sale). */
function earlySaleRow(i: Instrument, held: number, colspan: number) {
  const accs = ledger.positions.filter(p => p.instrumentId === i.id && p.quantity > 0);
  const date = h('input', { type: 'date', class: 'pf-input', value: asOf, 'aria-label': 'Data vânzării' }) as HTMLInputElement;
  const units = h('input', { class: 'pf-input pf-num', inputmode: 'decimal', value: String(held), 'aria-label': 'Unități vândute' }) as HTMLInputElement;
  const total = h('input', { class: 'pf-input pf-num', inputmode: 'decimal', placeholder: `suma încasată (${i.currency})`, 'aria-label': 'Suma totală încasată' }) as HTMLInputElement;
  const fees = h('input', { class: 'pf-input pf-num', inputmode: 'decimal', placeholder: 'comision', 'aria-label': 'Comision' }) as HTMLInputElement;
  const acc = h('select', { class: 'pf-input', 'aria-label': 'Contul' }, ...accs.map(p => h('option', { value: p.accountId }, `${accName(p.accountId)} (${qty(p.quantity)})`))) as HTMLSelectElement;
  const info = h('span', { class: 'inv-muted' });
  const calc = () => {
    const q = parseNum(units.value), amt = parseNum(total.value);
    const pos = accs.find(p => p.accountId === acc.value);
    if (!pos || q === undefined || amt === undefined || Number.isNaN(q) || Number.isNaN(amt) || q <= 0) { info.textContent = ''; return; }
    const gain = amt - (parseNum(fees.value) || 0) - pos.avgCost * q;
    info.textContent = `Preț / unitate ${money(amt / q, i.currency)} · câștig estimat ${money(gain, i.currency)} (cost mediu ${money(pos.avgCost, i.currency)})`;
  };
  for (const e of [units, total, fees, acc]) e.addEventListener('input', calc);
  const ok = h('button', { type: 'button', class: 'inv-btn inv-btn--primary' }, 'Înregistrează vânzarea');
  ok.addEventListener('click', () => {
    const q = parseNum(units.value), amt = parseNum(total.value), fee = parseNum(fees.value);
    const pos = accs.find(p => p.accountId === acc.value);
    if (!pos || q === undefined || amt === undefined || Number.isNaN(q) || Number.isNaN(amt) || q <= 0 || amt <= 0 || (fee !== undefined && Number.isNaN(fee))) { toast('Completează unitățile și suma încasată.', 'err'); return; }
    if (q > pos.quantity + 1e-9) { toast(`Ai doar ${qty(pos.quantity)} unități în acest cont.`, 'err'); return; }
    const tx: Transaction = clean({ id: newId(), date: date.value || asOf, type: 'sell' as TxType, accountId: pos.accountId, instrumentId: i.id, quantity: q, price: Math.round((amt / q) * 1e6) / 1e6, currency: i.currency, fees: fee, note: 'Vânzare anticipată (înainte de scadență)' });
    void commit(d => { d.transactions.push(tx); }, 'Vânzarea a fost înregistrată.');
  });
  return h('tr', { class: 'pf-subrow' }, h('td', { colspan: String(colspan) },
    h('div', { class: 'pf-btns' }, h('strong', {}, 'Vânzare anticipată:'), acc, date, units, total, fees, ok), info));
}

function renderPastCoupons() {
  const ledgers = new Map<string, Ledger>();
  const at = (d: string) => { let l = ledgers.get(d); if (!l) { l = computeLedger(data, fx, d); ledgers.set(d, l); } return l; };
  const list = pastCoupons(data, at, todayIso());
  const missing = list.filter(c => !c.recorded);
  const btn = $('#couponRecordBtn');
  btn.hidden = !missing.length;
  btn.textContent = `Înregistrează cupoanele lipsă (${missing.length})`;
  table($('#pastCouponTable'), ['Data', 'Titlu', 'Cont', ['Unități', 'num'], ['Cupon', 'num'], 'Stare'],
    list.map(c => h('tr', {}, td(fmtDate(c.date)), td(instName(c.instrumentId)), td(accName(c.accountId)), num(qty(c.quantity)), num(money(c.amount, c.currency)),
      td(h('span', { class: `pf-tag${c.recorded ? ' pf-tag--ok' : ' pf-tag--warn'}` }, c.recorded ? 'înregistrat' : 'lipsește')))),
    'Niciun cupon scadent încă (sau lipsesc scadența, cuponul ori nominalul titlurilor).');
}

async function recordMissingCoupons() {
  const ledgers = new Map<string, Ledger>();
  const at = (d: string) => { let l = ledgers.get(d); if (!l) { l = computeLedger(data, fx, d); ledgers.set(d, l); } return l; };
  const missing = pastCoupons(data, at, todayIso()).filter(c => !c.recorded);
  if (!missing.length || !confirm(`Adaugi ${missing.length} tranzacții de tip Dobândă (cupoanele calculate)? Verifică apoi sumele cu extrasul brokerului.`)) return;
  await commit(d => {
    for (const c of missing) d.transactions.push({ id: newId(), date: c.date, type: 'interest', accountId: c.accountId, instrumentId: c.instrumentId, amount: Math.round(c.amount * 100) / 100, currency: c.currency, note: 'Cupon calculat din datele titlului' });
  }, `${missing.length} cupoane au fost înregistrate.`);
}

function fillBondsFromTicker() {
  let n = 0;
  for (const tr of $$<HTMLTableRowElement>('#bondDataTable tr[data-bond]')) {
    const inst = instById(tr.dataset.bond);
    const hint = parseRoBondTicker(inst?.ticker);
    if (!hint) continue;
    const mat = tr.querySelector('input[name="maturity"]') as HTMLInputElement;
    // Keep a day George already typed for the same month; otherwise the 1st (check the exact day)
    if (!mat.value.startsWith(hint.maturityMonth)) { mat.value = `${hint.maturityMonth}-01`; mat.setAttribute('aria-invalid', 'true'); mat.title = 'Ziua exactă nu e în ticker: verific-o'; }
    (tr.querySelector('select[name="currency"]') as HTMLSelectElement).value = hint.currency;
    n++;
  }
  toast(n ? `Am completat ${n} titluri din ticker. Verifică ziua scadenței, completează cuponul și valoarea nominală, apoi „Salvează”.` : 'Niciun ticker în formatul R + an + lună (ex. R3202AE).', n ? 'ok' : 'err');
}

async function saveBondData() {
  const edits: { id: string; currency: Currency; maturity?: string; coupon?: number; faceValue?: number; freq: 1 | 2 | 4 | 12 }[] = [];
  for (const tr of $$<HTMLTableRowElement>('#bondDataTable tr[data-bond]')) {
    const val = (n: string) => (tr.querySelector(`[name="${n}"]`) as HTMLInputElement | HTMLSelectElement).value.trim();
    const coupon = parseNum(val('coupon')), face = parseNum(val('faceValue'));
    if (Number.isNaN(coupon) || Number.isNaN(face) || (coupon ?? 0) < 0 || (face ?? 1) <= 0) { toast(`Cupon sau nominal invalid la ${instName(tr.dataset.bond)}.`, 'err'); return; }
    edits.push({ id: tr.dataset.bond!, currency: val('currency') as Currency, maturity: val('maturity') || undefined, coupon: coupon !== undefined ? coupon / 100 : undefined, faceValue: face, freq: Number(val('freq')) as 1 | 2 | 4 | 12 });
  }
  const moved = data.transactions.filter(t => edits.some(e => e.id === t.instrumentId && e.currency !== t.currency));
  const sync = moved.length > 0 && confirm(`${moved.length} tranzacții cu aceste titluri sunt în altă monedă decât titlul. Le schimbi și pe ele? (Sumele rămân aceleași.)`);
  await commit(d => {
    for (const e of edits) {
      const i = d.instruments.find(x => x.id === e.id);
      if (!i) continue;
      i.currency = e.currency;
      if (e.maturity) i.maturity = e.maturity; else delete i.maturity;
      if (e.coupon !== undefined) i.coupon = e.coupon; else delete i.coupon;
      if (e.faceValue !== undefined) i.faceValue = e.faceValue; else delete i.faceValue;
      if (i.assetClass !== 'gov_bond') i.assetClass = 'gov_bond';
      const cal = (d.calendar ??= {});
      const list = (cal.bonds ?? []).filter(b => b.instrumentId !== e.id);
      if (e.freq !== 1) list.push({ instrumentId: e.id, frequency: e.freq });
      cal.bonds = list;
    }
    if (sync) for (const t of d.transactions) { const e = edits.find(x => x.id === t.instrumentId); if (e) t.currency = e.currency; }
  }, sync ? `Datele titlurilor și ${moved.length} tranzacții au fost actualizate.` : 'Datele titlurilor au fost salvate.');
}

function renderBondFlows() {
  const flows = bondCashflows(data, ledger, asOf);
  const years = flowsByYear(flows);
  const cell = (m: Partial<Record<Currency, number>>) => Object.entries(m).filter(([, v]) => v).map(([c, v]) => money0(v, c)).join(' + ') || '—';
  const ronOf = (m: Partial<Record<Currency, number>>) => Object.entries(m).reduce((s, [c, v]) => s + (convert1(v ?? 0, c as Currency) ?? 0), 0);
  table($('#bondFlowTable'), ['An', ['Cupoane', 'num'], ['Scadențe (principal)', 'num'], ['Total în lei azi', 'num']],
    years.map(y => h('tr', {}, td(String(y.year)), num(cell(y.coupons)), num(cell(y.principal)), num(money0(ronOf(y.coupons) + ronOf(y.principal), 'lei')))),
    'Nicio încasare viitoare: completează mai sus scadența, cuponul și valoarea nominală.');
  const until = new Date(`${asOf}T00:00:00Z`); until.setUTCFullYear(until.getUTCFullYear() + 1);
  const limit = until.toISOString().slice(0, 10);
  table($('#bondNextTable'), ['Data', 'Titlu', 'Cont', 'Ce', ['Unități', 'num'], ['Sumă', 'num']],
    flows.filter(f => f.date <= limit).map(f => h('tr', {}, td(fmtDate(f.date)), td(instName(f.instrumentId)), td(accName(f.accountId)),
      td(f.kind === 'coupon' ? 'Cupon' : 'Scadență (principal)'), num(qty(f.quantity)), num(money(f.amount, f.currency)))),
    'Nicio încasare în următoarele 12 luni.');
}

/** Amount in RON at today's BNR rate (null when the rate is missing). */
function convert1(amount: number, cur: Currency): number | null {
  const r = fx.rate(cur, asOf);
  return r ? amount * r.ron : null;
}

function bondFlowOption(t: ChartTheme): EChartsCoreOption {
  const years = flowsByYear(bondCashflows(data, ledger, asOf));
  const ron = (m: Partial<Record<Currency, number>>) => Math.round(Object.entries(m).reduce((s, [c, v]) => s + (convert1(v ?? 0, c as Currency) ?? 0), 0));
  return {
    tooltip: { ...tooltipBase(t), trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => money0(Number(v), 'lei') },
    xAxis: { type: 'category', data: years.map(y => String(y.year)), ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: (v: number) => `${NF0.format(v / 1000)}k` } },
    series: [
      { name: 'Cupoane', type: 'bar', stack: 'f', data: years.map(y => ron(y.coupons)), barMaxWidth: 42 },
      { name: 'Scadențe (principal)', type: 'bar', stack: 'f', data: years.map(y => ron(y.principal)), barMaxWidth: 42 },
    ],
    graphic: years.length ? undefined : [{ type: 'text', left: 'center', top: 'middle', style: { text: 'Completează scadența, cuponul și nominalul', fill: t.muted, fontSize: 14 } }],
  };
}

// ─── Bonds table ───

function renderLadder() {
  const rows = bondLadder(data, ledger, fx, asOf);
  const total = rows.reduce((s, r) => s + (r.faceRon ?? 0), 0);
  table($('#ladderTable'), ['Scadență', 'Instrument', 'Cont', ['Cantitate', 'num'], ['Nominal', 'num'], ['Cupon / an', 'num'], ['În lei', 'num'], 'Status'],
    rows.map(r => h('tr', {},
      td(fmtDate(r.maturity)), td(instName(r.instrumentId)), td(accName(r.accountId)), num(qty(r.quantity)),
      num(money(r.face, r.currency)), num(r.yearlyCoupon !== null ? money(r.yearlyCoupon, r.currency) : '—'), num(money0(r.faceRon, 'lei')),
      td(r.matured ? h('span', { class: 'pf-tag pf-tag--warn', title: 'Înregistrează răscumpărarea ca vânzare la valoarea nominală' }, 'scadent') : h('span', { class: 'pf-tag' }, 'activ')),
    )),
    'Niciun titlu de stat cu dată de scadență.',
    rows.length ? h('tr', {}, h('td', { colspan: '6' }, 'Total'), num(money0(total, 'lei')), td('')) : undefined);
}

// ─── Gains & income per year ───

function renderGains() {
  const sel = $<HTMLSelectElement>('#yearSel');
  const years = new Set<number>([Number(asOf.slice(0, 4))]);
  for (const t of data.transactions) years.add(Number(t.date.slice(0, 4)));
  const prev = sel.value;
  sel.replaceChildren(h('option', { value: 'all' }, 'Toți anii'), ...[...years].sort((a, b) => b - a).map(y => h('option', { value: String(y) }, String(y))));
  sel.value = prev === 'all' || (prev && years.has(Number(prev))) ? prev : asOf.slice(0, 4);
  const year = sel.value === 'all' ? null : Number(sel.value);
  // Gains of past years need the full history, not only up to the valuation date
  const full = computeLedger(data, fx);
  const y = yearTotals(full, year);
  const stat = (label: string, v: string, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, v));
  $('#yearStats').replaceChildren(
    stat('Câștiguri (RON)', money0(y.gainRon, 'lei'), signClass(y.gainRon)),
    stat('Pierderi (RON)', money0(y.lossRon, 'lei'), signClass(y.lossRon)),
    stat('Rezultat net (RON)', money0(y.netGainRon, 'lei'), signClass(y.netGainRon)),
    stat('Dividende brute / impozit (RON)', `${money0(y.divRon)} / ${money0(y.divTaxRon)}`),
    stat('Dobânzi brute / impozit (RON)', `${money0(y.intRon)} / ${money0(y.intTaxRon)}`),
    stat('Comisioane separate (RON)', money0(y.feesRon, 'lei')),
  );
  if (y.missing) $('#yearStats').append(stat('Fără curs', `${y.missing} rânduri`, 'pf-neg'));

  const gy = gainsByYear(data, fx, prices, todayIso());
  table($('#gainsYearsTable'), ['An', ['Realizat (vânzări)', 'num'], ['Nerealizat la final', 'num'], ['Nerealizat: schimbare în an', 'num'], ['Dividende nete', 'num'], ['Dobânzi / cupoane', 'num'], ['din care neimpozabile', 'num']],
    gy.map(g => h('tr', {}, td(String(g.year)), num(money0(g.realizedRon, 'lei'), signClass(g.realizedRon)), num(money0(g.unrealizedEndEur, '€'), signClass(g.unrealizedEndEur)),
      num(money0(g.unrealizedChangeEur, '€'), signClass(g.unrealizedChangeEur)), num(money0(g.dividendsNetRon, 'lei')), num(money0(g.interestRon, 'lei')), num(money0(g.interestExemptRon, 'lei')))),
    'Nicio tranzacție încă.');
  const inYear = (d: string) => year === null || d.startsWith(`${year}-`);
  table($('#realizedTable'), ['Data', 'Instrument', 'Cont', ['Cantitate', 'num'], ['Încasare', 'num'], ['Cost mediu', 'num'], ['Câștig', 'num'], ['Câștig (RON)', 'num']],
    full.realized.filter(r => inYear(r.date)).map(r => h('tr', {},
      td(fmtDate(r.date)), td(instName(r.instrumentId)), td(accName(r.accountId)), num(qty(r.quantity)),
      num(money(r.proceeds, r.currency)), num(money(r.cost, r.currency)), num(money(r.gain, r.currency), signClass(r.gain)), num(money(r.gainRon, 'lei'), signClass(r.gainRon)),
    )), year === null ? 'Nicio vânzare încă. Câștigul realizat apare după prima vânzare.' : 'Nicio vânzare în acest an.');
  table($('#incomeTable'), ['Data', 'Tip', 'Instrument / cont', ['Brut', 'num'], ['Impozit reținut', 'num'], ['Net', 'num'], ['Brut (RON)', 'num'], ['Impozit (RON)', 'num']],
    full.income.filter(r => inYear(r.date)).map(r => h('tr', {},
      td(fmtDate(r.date)), td(TX_TYPE_LABEL[r.type]), td(r.instrumentId ? instName(r.instrumentId) : accName(r.accountId)),
      num(money(r.gross, r.currency)), num(money(r.withheld, r.currency)), num(money(r.net, r.currency)), num(money(r.grossRon, 'lei')), num(money(r.withheldRon, 'lei')),
    )), 'Niciun dividend sau dobândă în acest an.');
}

// ─── Render all ───

function renderAll() {
  recompute();
  fillSelects();
  renderSummary();
  renderPositions();
  renderTransactions();
  renderAccounts();
  renderInstruments();
  renderFx();
  renderPensions();
  renderTargets();
  renderDrift();
  renderExposure();
  renderRebalance();
  renderLadder();
  renderBondData();
  renderBondClassWarn();
  renderBondFlows();
  renderPastCoupons();
  renderGains();
  updateCharts();
}

// ─── Tabs ───

function showTab(key: string, focus = false) {
  const tabs = $$<HTMLButtonElement>('[role="tab"][data-tab]');
  if (!tabs.some(t => t.dataset.tab === key)) key = tabs[0].dataset.tab!;
  for (const t of tabs) {
    const on = t.dataset.tab === key;
    t.setAttribute('aria-selected', on ? 'true' : 'false');
    t.tabIndex = on ? 0 : -1;
    $(`#panel-${t.dataset.tab}`).hidden = !on;
    if (on && focus) t.focus();
  }
  if (location.hash !== `#${key}`) history.replaceState(null, '', `#${key}`);
  ensureCharts(key);
}

function initTabs() {
  const tabs = $$<HTMLButtonElement>('[role="tab"][data-tab]');
  for (const t of tabs) {
    t.addEventListener('click', () => showTab(t.dataset.tab!));
    t.addEventListener('keydown', e => {
      const i = tabs.indexOf(t);
      const next = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length] : null;
      if (next) { e.preventDefault(); showTab(next.dataset.tab!, true); }
    });
  }
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
}

// ─── Wiring ───

function wire() {
  const asOfEl = $<HTMLInputElement>('#asOf');
  asOfEl.value = asOf;
  const showToday = () => { $('#asOfToday').hidden = !asOfManual; };
  asOfEl.addEventListener('change', () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfEl.value)) return;
    asOf = asOfEl.value;
    asOfManual = asOf !== todayIso();
    showToday();
    renderAll();
  });
  $('#asOfToday').addEventListener('click', () => { asOfManual = false; asOf = todayIso(); asOfEl.value = asOf; showToday(); renderAll(); });
  // A page left open overnight (or the phone app) moves to the new day by itself
  const followToday = () => {
    if (asOfManual || document.hidden || asOf === todayIso()) return;
    asOf = todayIso(); asOfEl.value = asOf; renderAll(); void refreshMarket(true);
  };
  document.addEventListener('visibilitychange', followToday);
  window.addEventListener('focus', followToday);
  $('#couponRecordBtn').addEventListener('click', () => { void recordMissingCoupons(); });

  const txForm = $<HTMLFormElement>('#txForm');
  (txForm.elements.namedItem('date') as HTMLInputElement).value = todayIso();
  txForm.addEventListener('submit', submitTx);
  txForm.addEventListener('reset', () => setTimeout(() => { (txForm.elements.namedItem('date') as HTMLInputElement).value ||= todayIso(); updateTxFields(); }));
  (txForm.elements.namedItem('type') as HTMLSelectElement).addEventListener('change', updateTxFields);
  // Default the currency to the instrument's (or the account's) when picked
  (txForm.elements.namedItem('instrumentId') as HTMLSelectElement).addEventListener('change', e => {
    const i = instById((e.target as HTMLSelectElement).value);
    if (i) (txForm.elements.namedItem('currency') as HTMLSelectElement).value = i.currency;
  });
  (txForm.elements.namedItem('accountId') as HTMLSelectElement).addEventListener('change', e => {
    const a = data.accounts.find(x => x.id === (e.target as HTMLSelectElement).value);
    const instSel = txForm.elements.namedItem('instrumentId') as HTMLSelectElement;
    if (a && !instSel.value) (txForm.elements.namedItem('currency') as HTMLSelectElement).value = a.currency;
  });
  updateTxFields();

  $('#accountForm').addEventListener('submit', e => submitAccount(e as SubmitEvent));
  $('#instrumentForm').addEventListener('submit', e => submitInstrument(e as SubmitEvent));
  initSourceLookup($<HTMLFormElement>('#instrumentForm'));
  $('#fxForm').addEventListener('submit', e => submitFx(e as SubmitEvent));
  $('#priceForm').addEventListener('submit', e => submitPrice(e as SubmitEvent));
  $('#pensionForm').addEventListener('submit', e => submitPension(e as SubmitEvent));
  $('#targetForm').addEventListener('submit', e => submitTarget(e as SubmitEvent));
  $('#rebForm').addEventListener('submit', e => { e.preventDefault(); renderRebalance(); });
  $('#fullRebForm').addEventListener('submit', e => { void renderFullRebalance(e as SubmitEvent); });
  for (const id of ['#fxForm', '#priceForm', '#pensionForm']) ($(id).querySelector('input[name="date"]') as HTMLInputElement).value = todayIso();
  for (const f of $$<HTMLFormElement>('form.pf-form')) f.addEventListener('reset', () => { for (const x of $$('[aria-invalid="true"]', f)) x.setAttribute('aria-invalid', 'false'); });

  $('#txFilter').addEventListener('change', renderTransactions);
  $('#txInstFilter').addEventListener('change', renderTransactions);
  $('#txSelectAll').addEventListener('click', () => { for (const id of shownTxIds) selected.add(id); renderTransactions(); });
  $('#bulkClearBtn').addEventListener('click', () => { selected.clear(); renderTransactions(); });
  $('#bulkCurrencyBtn').addEventListener('click', () => { void bulkCurrency(); });
  $('#bulkAccountBtn').addEventListener('click', () => { void bulkAccount(); });
  $('#bulkDeleteBtn').addEventListener('click', () => { void bulkDelete(); });
  $('#bondFillBtn').addEventListener('click', fillBondsFromTicker);
  $('#bondShowAll').addEventListener('change', renderBondData);
  $('#bondSaveBtn').addEventListener('click', () => { void saveBondData(); });
  $('#yearSel').addEventListener('change', renderGains);
  $('#csvBtn').addEventListener('click', downloadCsv);
  for (const id of ['#incPension', '#incCash']) $(id).addEventListener('change', () => { renderDrift(); renderExposure(); renderRebalance(); updateCharts(); });
}

async function init() {
  wire();
  initTabs();
  onCurrencyChange(() => { if (loaded) renderSummary(); });
  recompute();
  showTab(location.hash.slice(1));
  try {
    loaded = await loadDoc('data');
    data = loaded.doc;
    renderAll();
    await refreshMarket(true);
  } catch (e) {
    $('#loadState').textContent = (e as Error).message;
    toast((e as Error).message, 'err');
  }
}

init();
