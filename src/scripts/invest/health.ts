// "Stare sistem" card on /vault/invest/date/: did the daily cron, BNR, prices and e-mails work?
// Read-only: GET /vault/api/invest/health (worker/health.ts → src/lib/invest/health.ts).
import { fmtDateTime } from './common';
import { h, fmtDate } from './dom';
import type { HealthReport, HealthLevel, HealthArea, PriceKind, EmailKind } from '../../lib/invest/health';
import { apiFetch } from './api-fetch';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const LEVEL: Record<HealthLevel | 'na', string> = { ok: '✓ totul merge', warn: '! de verificat', error: '✕ problemă', na: '– necunoscut' };
const AREA_LINK: Record<HealthArea, [string, string]> = {
  run: ['/vault/invest/', 'Panou'],
  fx: ['/vault/invest/', 'Panou'],
  prices: ['/vault/invest/portofoliu/', 'Portofoliu'],
  history: ['/vault/invest/oportunitati/', 'Scăderi'],
  email: ['/vault/invest/oportunitati/', 'Scăderi'],
  monthly: ['/vault/invest/rapoarte/', 'Rapoarte'],
};
const PRICE: Record<PriceKind, [HealthLevel | 'na', string]> = {
  ok: ['ok', '✓ la zi'],
  stale: ['warn', '! vechi'],
  error: ['error', '✕ eroare'],
  invalid: ['error', '✕ sursă greșită'],
  pending: ['na', '… neverificat'],
  manual: ['na', 'manual'],
  face: ['na', 'valoare nominală'],
};
const MAIL: Record<EmailKind, string> = {
  alert: 'Alerte', 'alert-test': 'Alerte (test)', monthly: 'Rezumat lunar', 'monthly-test': 'Rezumat lunar (test)',
};
const ALERT_KIND: Record<string, string> = {
  drawdown: 'scădere de la maxim', stale: 'prețuri vechi', du: 'Declarația unică', maturity: 'scadențe', reinvest: 'de reinvestit', realestate: 'imobiliare',
};

const badge = (level: HealthLevel | 'na', text = LEVEL[level]) => h('span', { class: `hs-badge hs-badge--${level}` }, text);
const when = (iso: string | null) => (iso ? fmtDateTime(iso) : 'niciodată');
const row = (...cells: (Node | string)[]) => h('tr', {}, ...cells.map(c => h('td', {}, c)));

function show(id: string, rows: HTMLElement[]) {
  const table = $(id);
  table.querySelector('tbody')!.replaceChildren(...rows);
  table.hidden = !rows.length;
  return !!rows.length;
}

function render(r: HealthReport) {
  const card = $('stare');
  card.classList.remove('hs-card--warn', 'hs-card--error');
  if (r.level !== 'ok') card.classList.add(`hs-card--${r.level}`);
  $('hsBadge').replaceWith(Object.assign(badge(r.level), { id: 'hsBadge' }));
  $('hsSummary').textContent = r.summary;

  // Problems, each with what to do
  const list = $('hsProblems');
  list.replaceChildren(...r.problems.map(p => {
    const [href, label] = AREA_LINK[p.area];
    return h('li', { class: 'hs-problem' },
      badge(p.level, p.level === 'error' ? '✕' : '!'), h('strong', {}, p.message),
      h('span', {}, 'Ce faci: ', p.action, ' ', h('a', { href }, `${label} →`)));
  }));
  list.hidden = !r.problems.length;

  // Overview
  const fxDetail = r.fx.ok === null ? 'încă nu s-a verificat'
    : `ultimul curs: ${r.fx.latestDate ? fmtDate(r.fx.latestDate) : '—'}${r.fx.message ? ` · ${r.fx.message}` : ''}`;
  const runLevel: HealthLevel | 'na' = r.run.lastCronRun === null ? 'na' : !r.run.missedWeekdays ? 'ok' : r.problems.find(p => p.area === 'run')!.level;
  show('hsChecks', [
    row('Actualizare automată (seara)', badge(runLevel, runLevel === 'ok' ? '✓ a rulat' : runLevel === 'na' ? '– încă nu' : `! ${r.run.missedWeekdays} zile ratate`),
      `ultima: ${when(r.run.lastCronRun)}`),
    row('Ultima actualizare (oricare)', r.run.lastTrigger === 'manual' ? 'pornită de tine' : r.run.lastTrigger === 'cron' ? 'automată' : '—', when(r.run.lastRun)),
    row('Curs BNR', badge(r.fx.ok === null ? 'na' : r.fx.ok ? 'ok' : 'warn', r.fx.ok === null ? '–' : r.fx.ok ? '✓ ok' : '! eroare'), fxDetail),
    row('Alerte pe e-mail', r.alerts.enabled ? 'pornite' : 'oprite', `ultima verificare: ${when(r.alerts.lastRun)}`),
    row('Rezumat lunar pe e-mail', r.monthly.enabled ? 'pornit' : 'oprit',
      r.monthly.lastSent ? `ultima lună trimisă: ${r.monthly.lastSent.slice(5, 7)}.${r.monthly.lastSent.slice(0, 4)}` : 'nicio lună trimisă încă'),
    row('Trimitere e-mail pe server', badge(r.emailConfigured ? 'ok' : 'error', r.emailConfigured ? '✓ configurată' : '✕ lipsește'), ''),
  ]);

  // Prices
  const prices = r.instruments.map(i => {
    const [lvl, text] = PRICE[i.kind];
    return row(
      h('span', {}, i.name, i.held ? '' : h('span', { class: 'hs-muted' }, ' (nedeținut)')),
      badge(lvl, text),
      i.lastDate ? fmtDate(i.lastDate) : '—',
      [i.symbol, i.message].filter(Boolean).join(' · '),
    );
  });
  $('hsPricesTitle').hidden = !show('hsPrices', prices);

  // E-mails (kinds only, never amounts or subjects)
  const mails = r.emails.map(e => row(
    fmtDateTime(e.at),
    `${MAIL[e.kind]}${e.what.length ? `: ${e.kind.startsWith('monthly') ? e.what.map(m => `${m.slice(5, 7)}.${m.slice(0, 4)}`).join(', ') : e.what.map(k => ALERT_KIND[k] ?? k).join(', ')}` : ''}`,
    e.ok ? badge('ok', '✓ trimis') : h('span', {}, badge('error', '✕ eșuat'), ' ', e.error ?? ''),
  ));
  $('hsMailsTitle').hidden = !show('hsMails', mails);

  // Long history
  const hist = r.history.map(x => row(
    x.name, badge(x.ok ? 'ok' : 'warn', x.ok ? '✓ ok' : '! lipsă'),
    x.from && x.to ? `${fmtDate(x.from)} – ${fmtDate(x.to)}` : (x.message ?? '—'),
    when(x.fetchedAt),
  ));
  $('hsHistoryBox').hidden = !show('hsHistory', hist);
}

async function load() {
  const btn = $<HTMLButtonElement>('hsReload');
  btn.disabled = true;
  try {
    const res = await apiFetch('/vault/api/invest/health', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(res.status === 404 ? 'Sesiunea a expirat sau nu ai acces. Reîncarcă pagina.' : `Eroare ${res.status}`);
    render((await res.json()) as HealthReport);
  } catch (e) {
    $('hsBadge').replaceWith(Object.assign(badge('na'), { id: 'hsBadge' }));
    $('hsSummary').textContent = `Starea nu a putut fi citită: ${(e as Error).message}`;
  } finally {
    btn.disabled = false;
  }
}

$('hsReload').addEventListener('click', () => void load());
void load();
if (location.hash === '#stare') $('stare').scrollIntoView();
