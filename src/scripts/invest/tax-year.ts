// Taxe → "Anul acesta": the current income year so far (year-end planning). Numbers only, informative.
// The calculation is src/lib/invest/tax-plan.ts; this file only renders it.
import { h, fmtDate, type Child } from './dom';
import { PARAM_BY_KEY, pv } from '../../lib/invest/tax-ro';
import { DEFAULT_CASS_ALERT_RON, type YearPlan } from '../../lib/invest/tax-plan';

const NF2 = new Intl.NumberFormat('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const NFQ = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 6 });
const NFP = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 });
const lei = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${NF2.format(n)} lei`);
const lei0 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${NF0.format(n)} lei`);
/** Signed change: "+150,00 lei" / "−100,00 lei" / "0,00 lei" */
const delta = (n: number) => (Math.abs(n) < 0.005 ? '0,00 lei' : `${n > 0 ? '+' : '−'}${NF2.format(Math.abs(n))} lei`);
const pct = (n: number) => `${NFP.format(n * 100)}%`;

const $ = (sel: string) => document.querySelector(sel) as HTMLElement;

const td = (v: Child, cls?: string) => h('td', { class: cls }, v);
const num = (v: Child, extra = '') => h('td', { class: `num ${extra}`.trim() }, v);
const tag = (text: string, kind: 'ok' | 'warn') => h('span', { class: `pf-tag pf-tag--${kind}` }, text);

function table(el: HTMLElement, head: (string | [string, 'num'])[], rows: HTMLElement[], empty: string, foot?: HTMLElement) {
  el.replaceChildren(
    h('thead', {}, h('tr', {}, ...head.map(c => (Array.isArray(c) ? h('th', { class: 'num', scope: 'col' }, c[0]) : h('th', { scope: 'col' }, c))))),
    h('tbody', {}, ...(rows.length ? rows : [h('tr', { class: 'pf-empty' }, h('td', { colspan: String(head.length) }, empty))])),
  );
  if (foot) el.append(h('tfoot', {}, foot));
}

export interface PlanView {
  plan: YearPlan | null;
  /** Current year (the tab's year, not the selector's) */
  year: number;
  accName: (id?: string) => string;
  instName: (id?: string) => string;
  alertRon: number | undefined;
}

/** Marks a section whose figures depend on unconfirmed parameters. */
function markUnconfirmed(key: string, keys: string[]) {
  const el = document.querySelector<HTMLElement>(`[data-unconf="${key}"]`);
  if (!el) return;
  const uniq = [...new Set(keys)];
  el.hidden = !uniq.length;
  el.replaceChildren(...(uniq.length ? [h('details', {},
    h('summary', {}, tag('neconfirmat', 'warn'), ` Cifrele de aici depind de ${uniq.length === 1 ? 'un parametru neconfirmat' : `${uniq.length} parametri neconfirmați`}`),
    h('ul', {}, ...uniq.map(k => h('li', {}, PARAM_BY_KEY.get(k)?.label ?? k))))] : []));
}

export function renderPlan(v: PlanView) {
  const status = $('#planStatus');
  const set = (k: string, val: string) => { $(`[data-plan="${k}"]`).textContent = val; };
  $('#planTitle').textContent = `Anul ${v.year}, până azi`;
  ($('#planForm').querySelector('[name="cassAlertRon"]') as HTMLInputElement).value = String(v.alertRon ?? DEFAULT_CASS_ALERT_RON);
  status.hidden = false;
  if (!v.plan) {
    status.className = 'tx-status tx-status--err';
    status.textContent = 'Nu există parametri fiscali. Deschide tab-ul „Parametri fiscali” și încarcă valorile cercetate.';
    for (const k of ['payable', 'tax', 'cass', 'withheld', 'toNext', 'deadline']) set(k, '—');
    for (const id of ['#planCatTable', '#planCassTable', '#planLossTable', '#planUnrealTable']) $(id).replaceChildren();
    $('#planCassText').textContent = '';
    $('#planOffsetText').textContent = '';
    return;
  }
  const { plan, unrealized, offset } = v.plan;
  const s = plan.set;
  const un = plan.unconfirmed;
  const allUnconf = new Set(Object.values(un).flat());

  // Status
  const msgs: string[] = [`Calculat la ${fmtDate(plan.asOf)}, din tranzacțiile de la 1 ianuarie ${plan.year} până azi.`];
  if (!plan.exactRules) msgs.push(`Pentru ${plan.year} nu ai parametri proprii; se folosesc cei din ${s.year}.`);
  if (allUnconf.size) msgs.push(`${allUnconf.size} parametri folosiți aici nu sunt confirmați — cifrele sunt provizorii.`);
  if (plan.missing.length) msgs.push(`${plan.missing.length} tranzacții nu au curs BNR și nu sunt incluse.`);
  status.className = `tx-status ${plan.exactRules && !allUnconf.size && !plan.missing.length ? 'tx-status--ok' : 'tx-status--warn'}`;
  status.textContent = msgs.join(' ');

  // Summary
  const c = plan.cass;
  set('payable', lei0(plan.du.payable));
  set('tax', lei0(plan.du.incomeTax));
  set('cass', c.tier ? `${lei0(plan.du.cass)} (prag ${c.tier})` : '0 lei');
  set('withheld', lei0(plan.du.withheld));
  set('toNext', c.toNext === null ? 'ultimul prag' : lei0(c.toNext));
  set('deadline', fmtDate(plan.du.deadline));

  // Categories
  const cat = plan.categories;
  const row = (label: string, base: number, tax: number | null, how: Child, cls = '') =>
    h('tr', { class: cls }, td(label), num(lei(base)), num(lei(tax)), td(how, 'pf-note'));
  table($('#planCatTable'), ['Categorie', ['Venit', 'num'], ['Impozit', 'num'], 'Cum se plătește'], [
    row('Broker străin — câștiguri din vânzări', cat.foreign.gains, null, 'suma vânzărilor cu câștig'),
    row('Broker străin — pierderi din vânzări', cat.foreign.losses, null, 'suma vânzărilor cu pierdere'),
    row('Broker străin — câștig net', cat.foreign.net, null, 'câștiguri minus pierderi'),
    row('− pierderi reportate folosite', -cat.foreign.lossUsed, null, `disponibil ${lei(plan.lossAvailable)}`),
    row('Broker străin — câștig impozabil', cat.foreign.taxable, cat.foreign.tax, `${pct(pv(s, 'cg.foreign.rate'))}, prin Declarația Unică`, 'tx-strong'),
    row('Broker RO — câștig net', cat.ro.net, cat.ro.withheld,
      h('span', {}, 'reținut de broker, final ', cat.ro.estimatedWithholding ? tag('estimat', 'warn') : '')),
    row('Dividende din România', cat.dividends.roGross, cat.dividends.roWithheld, 'reținut la sursă, final'),
    row('Dividende din străinătate', cat.dividends.foreignGross, cat.dividends.toPay, `credit fiscal ${lei(cat.dividends.credit)}; diferența prin Declarația Unică`),
    row('Dobânzi din România', cat.interest.roGross, cat.interest.roWithheld, 'reținut la sursă, final'),
    row('Dobânzi din străinătate', cat.interest.foreignGross, cat.interest.toPay, `credit fiscal ${lei(cat.interest.credit)}; diferența prin Declarația Unică`),
    row('Dobânzi la titluri de stat (Tezaur, Fidelis)', cat.interest.exempt, 0, 'neimpozabile'),
  ], '');
  markUnconfirmed('income', [...un.foreign, ...un.ro, ...un.dividends, ...un.interest]);

  // CASS
  const minWage = pv(s, 'cass.minWage');
  $('#planCassText').textContent = !c.tiers.length
    ? 'Parametrii nu au praguri CASS.'
    : `Baza CASS de până acum: ${lei0(c.base)} (salariu minim ${lei0(minWage)}). `
      + (c.tier ? `Ai atins pragul ${c.tier}: CASS ${lei0(c.due)}. ` : 'Ești sub primul prag: CASS 0 lei. ')
      + (c.toNext !== null
        ? `Încă ${lei0(c.toNext)} venit care intră în baza CASS până la pragul ${c.tier + 1} (${lei0(c.nextThreshold)}); acolo CASS devine ${lei0(c.nextDue)}, adică ${lei0(c.extraCass)} în plus.`
        : 'Ești la ultimul prag: CASS nu mai crește oricât ar crește venitul.');
  table($('#planCassTable'), ['Prag', ['Salarii minime', 'num'], ['De la venitul', 'num'], ['CASS datorat', 'num'], ''],
    c.tiers.map(t => h('tr', { class: t.tier === c.tier ? 'tx-reached' : '' },
      td(`Pragul ${t.tier}`), num(NF0.format(t.multiple)), num(lei0(t.threshold)), num(lei0(t.due)),
      td(t.tier === c.tier ? tag('atins acum', 'ok') : t.reached ? 'depășit' : t.tier === c.tier + 1 ? `mai sunt ${lei0(c.toNext)}` : '', 'pf-note'))),
    'Fără praguri CASS.');
  markUnconfirmed('cass', un.cass);

  // Carried losses
  const lossRows = plan.carryIn.map(b => h('tr', {}, td(String(b.year)), num(lei(b.amount)), td(String(b.expiresAfter))));
  table($('#planLossTable'), ['Anul pierderii', ['Disponibilă la 1 ianuarie', 'num'], 'Se poate folosi până în'], lossRows,
    'Nicio pierdere reportată din anii trecuți.',
    lossRows.length ? h('tr', {}, td('Total'), num(lei(plan.lossAvailable)), td(`folosit deja în ${plan.year}: ${lei(plan.lossUsed)}`, 'pf-note')) : undefined);
  markUnconfirmed('losses', un.losses);

  // Unrealized losses at the foreign broker
  const losses = unrealized.rows.filter(r => r.gainRon < 0);
  table($('#planUnrealTable'), ['Instrument', 'Cont', ['Cant.', 'num'], ['Valoare azi', 'num'], ['Cost fiscal', 'num'], ['Pierdere', 'num'], ['Impozit', 'num'], ['CASS', 'num'], ['Pierdere reportabilă în plus', 'num']],
    losses.map(r => h('tr', {},
      td(v.instName(r.instrumentId)), td(v.accName(r.accountId)), num(NFQ.format(r.quantity)),
      num(h('span', { title: `${NFQ.format(r.price)} ${r.currency} la ${fmtDate(r.priceDate)}` }, lei(r.valueRon))),
      num(lei(r.costRon)), num(lei(r.gainRon), 'pf-neg'), num(delta(r.taxDelta)), num(delta(r.cassDelta)), num(lei(r.carryDelta)))),
    'Nicio poziție deschisă sub cost la brokerul străin.');
  const notes: string[] = [];
  if (offset.count) {
    notes.push(`${offset.count === 1 ? 'O singură pierdere nerealizată' : `Toate cele ${offset.count} pierderi nerealizate la un loc`}: ${lei(offset.lossRon)}. Dacă ${offset.count === 1 ? 'ar fi realizată' : 'ar fi realizate toate'} azi, impozitul pe ${plan.year} s-ar schimba cu ${delta(offset.taxDelta)}, CASS cu ${delta(offset.cassDelta)}, iar pierderea de reportat în anii următori ar crește cu ${lei(offset.carryDelta)}.`);
    notes.push(`Câștigul impozabil de până acum la brokerul străin (după pierderile reportate) este ${lei(offset.offsettable)}.`);
  }
  if (unrealized.missingPrice.length) notes.push(`${unrealized.missingPrice.length} poziții fără preț nu sunt incluse.`);
  if (unrealized.missingFx.length) notes.push(`${unrealized.missingFx.length} poziții fără curs nu sunt incluse.`);
  if (unrealized.exempt) notes.push(`${unrealized.exempt} poziții în titluri de stat nu sunt incluse (câștigurile lor sunt marcate neimpozabile).`);
  $('#planOffsetText').textContent = notes.join(' ');
  markUnconfirmed('unrealized', un.unrealized);
}
