// /vault/invest/obiective/ — financial goals. Logic in src/lib/invest/goals.ts; this file loads, renders and saves
// data.json `goals`. Values of the sources come from goals-data.ts (same sources as Avere netă).
import { loadDoc, saveDoc, loadMarket, type Loaded } from './api';
import { toast } from './common';
import { h, todayIso, fmtDate } from './dom';
import { chartIn } from './chart-slot';
import { axisStyle } from './charts';
import { goalContext, goalMarketYears, type GoalContext } from './goals-data';
import { validateDoc } from '../../lib/invest/validate';
import type { FinancialGoal, GoalLink, GoalPriority, InvestData } from '../../lib/invest/types';
import {
  GOAL_PRIORITY_LABEL, GOAL_STATE_LABEL, goalStatus, goalTarget, goalPath, sortGoals, sourceUsage, type GoalStatus,
} from '../../lib/invest/goals';
import { effectivePrice } from '../../lib/invest/leads';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('glForm');
const field = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement = HTMLInputElement>(n: string) => form.elements.namedItem(n) as T;
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const eur = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${NF0.format(n)} €`);
const pct = (n: number) => `${NF1.format(n * 100)} %`;
/** "1.234,5", "1234.5", "1 234,5" → number. Empty → undefined. Invalid → NaN. */
function parseNum(s: string): number | undefined {
  const t = s.trim().replace(/\s/g, '');
  if (!t) return undefined;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}
const numStr = (n: number | undefined, scale = 1) => (n === undefined ? '' : String(Math.round(n * scale * 1e6) / 1e6).replace('.', ','));
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const today = todayIso();
let loaded: Loaded<'data'> | null = null;
let data: InvestData | null = null;
let ctx: GoalContext | null = null;
let editing: FinancialGoal | null = null;

const goals = () => data?.goals ?? [];
const sourceLabel = (key: string) => ctx?.options.find(o => o.key === key)?.label ?? 'sursă fără valoare azi';

async function persist(mutate: (d: InvestData) => void, ok: string): Promise<boolean> {
  if (!loaded) return false;
  const next = structuredClone(loaded.doc);
  mutate(next);
  const problems = validateDoc('data', next);
  if (problems.length) { toast(`Date invalide: ${problems.slice(0, 2).join('; ')}`, 'err'); return false; }
  try {
    loaded = await saveDoc('data', loaded, next);
    data = loaded.doc;
    toast(ok);
    return true;
  } catch (e) {
    toast((e as Error).message, 'err');
    return false;
  }
}

// ─── List ───

const status = (g: FinancialGoal): GoalStatus =>
  goalStatus(g, { data: data!, values: ctx!.values, planReturn: ctx!.plan.nominal, today });

function monthLabel(offset: number) {
  const [y, m] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
}

function chart(el: HTMLElement, s: GoalStatus) {
  const T = s.target.amount!;
  const r = s.ret ?? 0;
  const months = Math.max(1, s.months);
  const labels = Array.from({ length: months + 1 }, (_, i) => monthLabel(i));
  const planned = goalPath(s.current, s.goal.monthly ?? 0, r, months);
  const needed = s.required && s.required > 0 && Math.abs(s.required - (s.goal.monthly ?? 0)) > 1 ? goalPath(s.current, s.required, r, months) : null;
  chartIn(el, t => ({
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    tooltip: { valueFormatter: (v: unknown) => eur(Number(v)) },
    xAxis: { type: 'category', data: labels, boundaryGap: false, ...axisStyle(t) },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: (v: number) => NF0.format(v) } },
    series: [
      {
        type: 'line', name: s.goal.monthly ? 'Cu suma ta' : 'Fără depuneri', data: planned, showSymbol: false,
        markLine: { silent: true, symbol: 'none', label: { color: t.muted, formatter: 'Țintă' }, lineStyle: { color: t.muted, type: 'dashed', width: 1 }, data: [{ yAxis: T }] },
      },
      ...(needed ? [{ type: 'line', name: 'Cu necesarul', data: needed, showSymbol: false, lineStyle: { type: 'dashed' } }] : []),
    ],
  }));
}

function goalCard(s: GoalStatus) {
  const g = s.goal;
  const T = s.target.amount;
  const bar = h('span');
  bar.style.width = `${Math.round((s.progress ?? 0) * 100)}%`;
  const dd = (label: string, value: string, note?: string) => h('div', {}, h('dt', {}, label), h('dd', {}, value, note ? h('small', {}, note) : null));
  const targetNote = s.target.linkName ? (g.link?.kind === 'lead' ? `${pct(g.link.pct)} din „${s.target.linkName}”` : `din „${s.target.linkName}”`) : undefined;
  const retNote = s.retFrom === 'goal' ? `randament propriu ${pct(s.ret!)}/an` : s.retFrom === 'plan' ? `randament din Plan ${pct(s.ret!)}/an` : 'fără randament (Plan necompletat)';
  const warnings: string[] = [];
  if (s.target.problem) warnings.push(s.target.problem);
  if (s.missingSources.length) warnings.push(`${s.missingSources.length === 1 ? 'O sursă alocată nu are valoare azi' : `${s.missingSources.length} surse alocate nu au valoare azi`} (ștearsă, închisă sau fără curs); nu e inclusă în „Ai acum”.`);
  if (!g.sources.length && !g.done) warnings.push('Niciun ban alocat încă.');
  const chartEl = h('div', { class: 'inv-chart gl-chart', role: 'img', 'aria-label': `Evoluția estimată a banilor pentru „${g.name}” până la termen, față de țintă` });
  const el = h('article', { class: `gl-card gl-card--${s.state}` },
    h('div', { class: 'gl-card__head' },
      h('h3', { class: 'gl-card__title' }, g.name),
      h('span', { class: `gl-badge gl-badge--${s.state}` }, GOAL_STATE_LABEL[s.state]),
    ),
    h('p', { class: 'gl-meta' }, `Termen ${fmtDate(g.targetDate)}${s.months > 0 && !g.done ? ` · ${s.months} ${s.months === 1 ? 'lună' : 'luni'}` : ''} · prioritate ${GOAL_PRIORITY_LABEL[g.priority].toLowerCase()}`),
    T !== null ? h('div', { class: 'gl-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round((s.progress ?? 0) * 100)), 'aria-label': 'Progres' }, bar) : null,
    h('dl', { class: 'nb-calc gl-calc' },
      dd('Ai acum', eur(s.current), T !== null ? `${pct(s.progress ?? 0)} din țintă` : undefined),
      dd('Ținta', eur(T), targetNote),
      ...(g.done ? [] : [
        dd('Necesar pe lună', s.required === null ? (T === null ? '—' : 'termen trecut') : eur(s.required), retNote),
        dd('Pui deoparte', g.monthly ? `${eur(g.monthly)}/lună` : '—'),
        dd('La termen, estimat', eur(s.projected), s.gap === null ? undefined : s.gap >= 0 ? `+${eur(s.gap)} peste țintă` : `${eur(-s.gap)} sub țintă`),
      ]),
    ),
    ...warnings.map(w => h('p', { class: 'gl-warn' }, w)),
    T !== null && !g.done && s.state !== 'overdue' ? chartEl : null,
    g.notes ? h('p', { class: 'gl-notes-text' }, g.notes) : null,
    h('div', { class: 'gl-btns' }, h('button', { type: 'button', class: 'inv-btn', 'data-edit': g.id }, 'Editează')),
  );
  return { el, chartEl, s, draw: T !== null && !g.done && s.state !== 'overdue' };
}

function renderList() {
  const list = sortGoals(goals());
  $('glState').textContent = list.length ? '' : 'Niciun obiectiv încă. Apasă „+ Obiectiv nou” (ex. avansul pentru un apartament, un fond pentru mașină).';
  const p = ctx!.plan;
  $('glReturn').textContent = p.nominal === null
    ? 'Plan necompletat: obiectivele fără randament propriu cresc doar din depuneri.'
    : `Randament folosit implicit: ${pct(p.nominal)}/an nominal (real ${pct(p.real!)} din Plan${p.source === 'override' ? ', cifra ta' : ', din alocare'} + inflație ${pct(p.inflation)}).${ctx!.missingFx.length ? ` Lipsește cursul pentru ${ctx!.missingFx.join(', ')}; acele sume nu sunt incluse.` : ''}`;
  const cards = list.map(g => goalCard(status(g)));
  $('glList').replaceChildren(...cards.map(c => c.el));
  for (const c of cards) if (c.draw) chart(c.chartEl, c.s);
  renderUsage();
}

function renderUsage() {
  const u = sourceUsage(goals());
  const table = $('glUse');
  const state = $('glUseState');
  if (!u.uses.length) { table.replaceChildren(); state.textContent = 'Niciun ban alocat încă.'; return; }
  const notes: string[] = [];
  if (u.over.length) notes.push(`Atenție: ${u.over.length === 1 ? 'o sursă e alocată' : `${u.over.length} surse sunt alocate`} peste 100 % — aceiași bani sunt numărați de două ori.`);
  if (u.overlap) notes.push('„Tot portofoliul” e alocat, iar un cont sau un instrument din portofoliu e alocat separat: o parte din bani poate fi numărată de două ori.');
  state.textContent = notes.join(' ');
  state.classList.toggle('gl-warn', notes.length > 0);
  table.replaceChildren(
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Sursă'), h('th', { scope: 'col', class: 'num' }, 'Valoare azi'), h('th', { scope: 'col', class: 'num' }, 'Alocat'), h('th', { scope: 'col', class: 'num' }, 'Liber'), h('th', { scope: 'col' }, 'Obiective'))),
    h('tbody', {}, ...u.uses.map(x => {
      const v = ctx!.values.get(x.key);
      const over = x.share > 1 + 1e-9;
      return h('tr', { class: over ? 'gl-over' : undefined },
        h('td', {}, sourceLabel(x.key)),
        h('td', { class: 'num' }, eur(v)),
        h('td', { class: 'num' }, pct(x.share)),
        h('td', { class: 'num' }, v === undefined ? '—' : eur(Math.max(0, v * (1 - x.share)))),
        h('td', {}, x.goals.join(', ')));
    })),
  );
}

// ─── Editor ───

function fillSelects() {
  const projects = data?.newBuilds?.projects ?? [];
  const leads = data?.propertyLeads ?? [];
  field<HTMLSelectElement>('projectId').replaceChildren(...(projects.length
    ? projects.map(p => h('option', { value: p.id }, p.name))
    : [h('option', { value: '' }, 'Niciun proiect în Bloc nou')]));
  field<HTMLSelectElement>('leadId').replaceChildren(...(leads.length
    ? leads.map(l => { const pr = effectivePrice(l); return h('option', { value: l.id }, `${l.title}${pr !== undefined ? ` · ${NF0.format(pr)} €` : ''}`); })
    : [h('option', { value: '' }, 'Niciun apartament în Lead-uri')]));
}

function renderSources(g: FinancialGoal | null) {
  const shares = new Map((g?.sources ?? []).map(s => [s.key, s.share]));
  const groups = new Map<string, HTMLElement[]>();
  for (const o of ctx!.options) {
    const row = h('label', { class: 'gl-src' },
      h('span', { class: 'gl-src__name' }, o.label, h('small', { 'data-amount': '' }, eur(o.valueEur))),
      h('span', { class: 'gl-src__in' }, h('input', { class: 'pf-input inv-plain', inputmode: 'decimal', autocomplete: 'off', 'data-src': o.key, value: shares.has(o.key) ? numStr(shares.get(o.key), 100) : '', 'aria-label': `Procent din ${o.label}` }), ' %'));
    const arr = groups.get(o.group) ?? [];
    arr.push(row);
    groups.set(o.group, arr);
  }
  // Keep sources that no longer exist visible, so George sees them and can clear them
  const gone = [...shares.keys()].filter(k => !ctx!.options.some(o => o.key === k));
  const kids: HTMLElement[] = [];
  for (const [group, rows] of groups) kids.push(h('p', { class: 'gl-src__group' }, group), ...rows);
  if (gone.length) kids.push(h('p', { class: 'gl-warn' }, `${gone.length === 1 ? 'O sursă alocată nu mai apare (ștearsă, închisă sau fără curs)' : `${gone.length} surse alocate nu mai apar (șterse, închise sau fără curs)`}; se scoate la salvare.`));
  if (!ctx!.options.length) kids.push(h('p', { class: 'inv-muted' }, 'Nicio sursă încă: adaugă conturi în Portofoliu sau active în Avere netă.'));
  $('glSources').replaceChildren(...kids);
}

function syncLinkFields() {
  const kind = field<HTMLSelectElement>('linkKind').value || 'manual';
  form.querySelectorAll<HTMLElement>('[data-for]').forEach(el => { el.hidden = el.dataset.for !== kind; });
  const draft = readForm(true);
  const hint = $('glTargetHint');
  if (!draft || !draft.link) { hint.textContent = ''; return; }
  const t = goalTarget(draft, data!);
  hint.textContent = t.amount !== null ? `Ținta calculată: ${eur(t.amount)}` : (t.problem ?? '');
}

function openEditor(g: FinancialGoal | null) {
  editing = g;
  fillSelects();
  form.reset();
  $('glEditTitle').textContent = g ? `Obiectiv: ${g.name}` : 'Obiectiv nou';
  $('glDelete').hidden = !g;
  field('name').value = g?.name ?? '';
  field('targetDate').value = g?.targetDate ?? '';
  field<HTMLSelectElement>('priority').value = g?.priority ?? 'medium';
  field<HTMLSelectElement>('linkKind').value = g?.link?.kind ?? '';
  field('targetEur').value = numStr(g?.targetEur);
  if (g?.link?.kind === 'newBuild') { field<HTMLSelectElement>('projectId').value = g.link.id; field<HTMLSelectElement>('basis').value = g.link.basis; }
  if (g?.link?.kind === 'lead') { field<HTMLSelectElement>('leadId').value = g.link.id; field('pct').value = numStr(g.link.pct, 100); }
  field('monthly').value = numStr(g?.monthly);
  field('ret').value = numStr(g?.ret, 100);
  field<HTMLTextAreaElement>('notes').value = g?.notes ?? '';
  field('done').checked = !!g?.done;
  renderSources(g);
  syncLinkFields();
  $('glEditor').hidden = false;
  $('glEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  field('name').focus({ preventScroll: true });
}

function closeEditor() {
  editing = null;
  $('glEditor').hidden = true;
}

/** Goal from the form; null + a toast on bad input (quiet = no toast, for the live target hint). */
function readForm(quiet = false): FinancialGoal | null {
  const fail = (msg: string, name?: string) => {
    if (!quiet) { toast(msg, 'err'); if (name) field(name).focus(); }
    return null;
  };
  const name = field('name').value.trim();
  const targetDate = field('targetDate').value;
  if (!quiet && !name) return fail('Scrie un nume.', 'name');
  if (!quiet && !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return fail('Alege termenul.', 'targetDate');
  const kind = field<HTMLSelectElement>('linkKind').value;
  let link: GoalLink | undefined;
  let targetEur: number | undefined;
  if (kind === 'newBuild') {
    const id = field<HTMLSelectElement>('projectId').value;
    if (!id) return fail('Nu ai niciun proiect în Bloc nou.');
    link = { kind: 'newBuild', id, basis: field<HTMLSelectElement>('basis').value === 'down' ? 'down' : 'beforeHandover' };
  } else if (kind === 'lead') {
    const id = field<HTMLSelectElement>('leadId').value;
    const p = parseNum(field('pct').value);
    if (!id) return fail('Nu ai niciun apartament în Lead-uri.');
    if (p === undefined || Number.isNaN(p) || p <= 0 || p > 100) return fail('Scrie avansul în procente (ex. 15).', 'pct');
    link = { kind: 'lead', id, pct: p / 100 };
  } else {
    targetEur = parseNum(field('targetEur').value);
    if (targetEur === undefined || Number.isNaN(targetEur) || targetEur <= 0) { if (!quiet) return fail('Scrie suma țintă în euro.', 'targetEur'); targetEur = undefined; }
  }
  const monthly = parseNum(field('monthly').value);
  if (monthly !== undefined && (Number.isNaN(monthly) || monthly < 0)) return fail('Suma lunară trebuie să fie un număr pozitiv.', 'monthly');
  const ret = parseNum(field('ret').value);
  if (ret !== undefined && (Number.isNaN(ret) || ret < -50 || ret > 100)) return fail('Randamentul e în procente pe an (ex. 4).', 'ret');
  const sources: FinancialGoal['sources'] = [];
  for (const input of $('glSources').querySelectorAll<HTMLInputElement>('input[data-src]')) {
    const v = parseNum(input.value);
    if (v === undefined || v === 0) continue;
    if (Number.isNaN(v) || v < 0 || v > 100) { if (!quiet) { toast('Procentele alocate sunt între 0 și 100.', 'err'); input.focus(); } return null; }
    sources.push({ key: input.dataset.src!, share: v / 100 });
  }
  const notes = field<HTMLTextAreaElement>('notes').value.trim();
  const g: FinancialGoal = {
    id: editing?.id ?? newId(), name: name || '—', targetDate: targetDate || today,
    priority: field<HTMLSelectElement>('priority').value as GoalPriority, sources, createdAt: editing?.createdAt ?? today,
  };
  if (link) g.link = link; else if (targetEur !== undefined) g.targetEur = targetEur;
  if (monthly !== undefined) g.monthly = monthly;
  if (ret !== undefined) g.ret = ret / 100;
  if (notes) g.notes = notes;
  if (field('done').checked) g.done = true;
  return g;
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const g = readForm();
  if (!g) return;
  const ok = await persist(d => {
    const list = d.goals ?? [];
    d.goals = list.some(x => x.id === g.id) ? list.map(x => (x.id === g.id ? g : x)) : [...list, g];
  }, 'Obiectiv salvat');
  if (ok) { closeEditor(); renderList(); }
});
form.addEventListener('change', e => { if ((e.target as HTMLElement).closest('fieldset')?.querySelector('[name="linkKind"]')) syncLinkFields(); });
form.addEventListener('input', e => { if ((e.target as HTMLElement).closest('fieldset')?.querySelector('[name="linkKind"]')) syncLinkFields(); });
$('glCancel').addEventListener('click', closeEditor);
$('glDelete').addEventListener('click', async () => {
  if (!editing || !confirm(`Ștergi obiectivul „${editing.name}”? Banii alocați nu sunt atinși.`)) return;
  const id = editing.id;
  const ok = await persist(d => { d.goals = (d.goals ?? []).filter(x => x.id !== id); if (!d.goals.length) delete d.goals; }, 'Obiectiv șters');
  if (ok) { closeEditor(); renderList(); }
});
$('glNew').addEventListener('click', () => openEditor(null));
$('glList').addEventListener('click', e => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-edit]')?.dataset.edit;
  const g = id ? goals().find(x => x.id === id) : undefined;
  if (g) openEditor(g);
});

async function init() {
  try {
    loaded = await loadDoc('data');
    data = loaded.doc;
    if (!loaded.exists) { $('glState').textContent = 'Fișierul de date nu există încă: creează-l din Panou.'; ($('glNew') as HTMLButtonElement).disabled = true; return; }
    const market = await loadMarket(goalMarketYears(data, today)).catch(() => ({ fx: [], prices: [] }));
    ctx = goalContext(data, market, today);
    renderList();
    const want = new URLSearchParams(location.search).get('id');
    const g = want ? goals().find(x => x.id === want) : undefined;
    if (g) openEditor(g);
  } catch (e) {
    $('glState').textContent = `Nu s-au putut încărca datele: ${(e as Error).message}`;
  }
}
init();
