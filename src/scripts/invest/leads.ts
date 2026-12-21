// /vault/invest/lead-uri/ — apartments for sale George calls about (data.json `propertyLeads`).
// Everything is typed by George; the page only adds € / m², discount and the warnings in leads.ts.
import { loadDoc, saveDoc, type Loaded } from './api';
import { toast } from './common';
import { h, todayIso, fmtDate } from './dom';
import { validateDoc } from '../../lib/invest/validate';
import { showFiles, wireFiles, deleteAllFiles, renderViewing, wireViewing, renderZones } from './lead-extras';
import type { PropertyLead, LeadStatus, PropertyScenario, InvestData } from '../../lib/invest/types';
import {
  LEAD_STATUS_LABEL, CLOSED_LEAD_STATUSES, LEAD_PHONE_CHECKS, pricePerSqm, discountPct, effectivePrice,
  leadFlags, sortLeads, leadMatches, leadsCsv, type LeadSort,
} from '../../lib/invest/leads';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('ldForm');
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const eur = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${NF0.format(n)} €`);
const newId = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let loaded: Loaded<'data'> | null = null;
let current: PropertyLead | null = null;
let dirty = false;

const leads = () => loaded?.doc.propertyLeads ?? [];

async function save(mutate: (d: InvestData) => void, ok: string): Promise<boolean> {
  if (!loaded) return false;
  const next = structuredClone(loaded.doc);
  mutate(next);
  const problems = validateDoc('data', next);
  if (problems.length) { toast(`Date invalide: ${problems.slice(0, 2).join('; ')}`, 'err'); return false; }
  try {
    loaded = await saveDoc('data', loaded, next);
    toast(ok);
    return true;
  } catch (e) {
    toast((e as Error).message, 'err');
    return false;
  }
}

// ─── List ───

function renderStats() {
  const all = leads();
  const count = (s: LeadStatus[]) => all.filter(l => s.includes(l.status)).length;
  const active = all.filter(l => !CLOSED_LEAD_STATUSES.includes(l.status)).length;
  const due = all.filter(l => l.nextActionDate && l.nextActionDate <= todayIso() && !CLOSED_LEAD_STATUSES.includes(l.status)).length;
  const stat = (label: string, v: string | number) => h('div', {}, h('dt', {}, label), h('dd', {}, String(v)));
  $('ldStats').replaceChildren(
    stat('Active', active), stat('Vizionări programate', count(['vizionare'])), stat('În negociere / ofertă', count(['negociere', 'oferta'])),
    stat('Pași de azi sau restanți', due),
  );
}

function renderList() {
  renderStats();
  renderZones(leads());
  const q = $<HTMLInputElement>('ldSearch').value;
  const st = $<HTMLSelectElement>('ldStatus').value;
  const sort = $<HTMLSelectElement>('ldSort').value as LeadSort;
  const shown = sortLeads(leads(), sort).filter(l =>
    (st === 'all' || (st === 'active' ? !CLOSED_LEAD_STATUSES.includes(l.status) : l.status === st)) && leadMatches(l, q));
  const today = todayIso();
  $('ldState').textContent = leads().length ? `${shown.length} din ${leads().length} lead-uri.` : 'Niciun lead încă. Apasă „+ Lead nou” când găsești un anunț.';
  const head = ['Apartament', 'Status', 'Cam.', 'mp', 'Etaj', 'An', 'Cerut', 'Negociat', '€/mp', 'Nota', 'Următorul pas', ''];
  const rows = shown.map(l => {
    const price = effectivePrice(l);
    const sqm = pricePerSqm(price, l.usableArea);
    const disc = discountPct(l.askingPriceEur, l.negotiatedPriceEur);
    const flags = leadFlags(l, today);
    const tr = h('tr', { class: CLOSED_LEAD_STATUSES.includes(l.status) ? 'ld-closed' : undefined, tabindex: '0', 'aria-label': `Deschide ${l.title}` },
      h('td', {}, h('strong', {}, l.title), flags.length ? h('span', { class: 'pf-tag pf-tag--warn ld-flagtag', title: flags.join('\n') }, `⚠ ${flags.length}`) : null,
        l.zone ? h('br') : null, l.zone ? h('small', { class: 'inv-muted' }, l.zone) : null),
      h('td', {}, h('span', { class: `ld-status ld-status--${l.status}` }, LEAD_STATUS_LABEL[l.status])),
      h('td', { class: 'num' }, l.rooms ?? ''), h('td', { class: 'num' }, l.usableArea ?? ''),
      h('td', { class: 'num' }, l.floor !== undefined ? `${l.floor === 0 ? 'P' : l.floor}${l.floorsTotal !== undefined ? `/${l.floorsTotal}` : ''}` : ''),
      h('td', { class: 'num' }, l.yearBuilt ?? ''),
      h('td', { class: 'num' }, eur(l.askingPriceEur)),
      h('td', { class: 'num' }, l.negotiatedPriceEur !== undefined ? `${eur(l.negotiatedPriceEur)}${disc !== null ? ` (−${NF0.format(disc * 100)}%)` : ''}` : '—'),
      h('td', { class: 'num' }, sqm !== null ? NF0.format(sqm) : '—'),
      h('td', {}, l.rating ? '★'.repeat(l.rating) : ''),
      h('td', { class: l.nextActionDate && l.nextActionDate <= today && !CLOSED_LEAD_STATUSES.includes(l.status) ? 'ld-due' : undefined },
        [l.nextActionDate ? fmtDate(l.nextActionDate) : '', l.nextAction ?? ''].filter(Boolean).join(' · ')),
      h('td', {}, l.link ? h('a', { href: l.link, target: '_blank', rel: 'noopener noreferrer', title: 'Deschide anunțul' }, 'anunț ↗') : ''),
    );
    const open = (ev: Event) => { if ((ev.target as HTMLElement).closest('a')) return; openEditor(l); };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', ev => { if ((ev as KeyboardEvent).key === 'Enter') open(ev); });
    return tr;
  });
  $('ldTable').replaceChildren(
    h('thead', {}, h('tr', {}, ...head.map((c, i) => h('th', { scope: 'col', class: i >= 2 && i <= 8 ? 'num' : undefined }, c)))),
    h('tbody', {}, ...(rows.length ? rows : [h('tr', { class: 'pf-empty' }, h('td', { colspan: String(head.length) }, leads().length ? 'Niciun lead pentru filtrul ales.' : '—'))])),
  );
}

// ─── Editor ───

const NUM_FIELDS = ['rooms', 'usableArea', 'floor', 'floorsTotal', 'yearBuilt', 'electricYear', 'plumbingYear', 'monthlyCostsRon', 'askingPriceEur', 'negotiatedPriceEur', 'rating'] as const;
const TEXT_FIELDS = ['title', 'status', 'link', 'source', 'contactName', 'contactPhone', 'zone', 'address', 'seismic', 'parking', 'condition', 'electric', 'plumbing', 'heating', 'windows', 'nextAction', 'nextActionDate', 'notes'] as const;
const BOOL_FIELDS = ['elevator', 'balcony'] as const;
const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function parseNum(s: string): number | undefined {
  const t = s.trim().replace(/\s/g, '');
  if (!t) return undefined;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : NaN;
}

function fillForm(l: PropertyLead) {
  form.reset();
  field('id').value = l.id;
  for (const k of TEXT_FIELDS) field(k).value = (l[k] as string | undefined) ?? '';
  for (const k of NUM_FIELDS) field(k).value = l[k] !== undefined ? String(l[k]).replace('.', ',') : '';
  for (const k of BOOL_FIELDS) field(k).value = l[k] === undefined ? '' : String(l[k]);
  (field('nextActionRemind') as HTMLInputElement).checked = !!l.nextActionRemind;
  if (!l.status) field('status').value = 'nou';
  renderChecks(l);
  renderLog(l);
  $<HTMLInputElement>('ldLogDate').value = todayIso();
}

/** Reads the form into a lead (keeps checks/log from `current`). Returns null and warns on a bad number. */
function readForm(): PropertyLead | null {
  if (!current) return null;
  const l: PropertyLead = { ...current, title: field('title').value.trim(), status: field('status').value as LeadStatus, updatedAt: todayIso() };
  for (const k of TEXT_FIELDS) {
    if (k === 'title' || k === 'status') continue;
    const v = field(k).value.trim();
    if (v) (l as unknown as Record<string, unknown>)[k] = v; else delete (l as unknown as Record<string, unknown>)[k];
  }
  for (const k of NUM_FIELDS) {
    const v = parseNum(field(k).value);
    if (Number.isNaN(v)) { toast(`„${field(k).value}” nu e un număr.`, 'err'); field(k).focus(); return null; }
    if (v !== undefined) (l as unknown as Record<string, unknown>)[k] = v; else delete (l as unknown as Record<string, unknown>)[k];
  }
  for (const k of BOOL_FIELDS) {
    const v = field(k).value;
    if (v) l[k] = v === 'true'; else delete l[k];
  }
  if ((field('nextActionRemind') as HTMLInputElement).checked) l.nextActionRemind = true; else delete l.nextActionRemind;
  return l;
}

function renderChecks(l: PropertyLead) {
  $('ldChecks').replaceChildren(...LEAD_PHONE_CHECKS.map(c => {
    const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = !!l.checks?.[c.id];
    cb.addEventListener('change', () => {
      if (!current) return;
      const checks = { ...(current.checks ?? {}) };
      if (cb.checked) checks[c.id] = true; else delete checks[c.id];
      current = { ...current, checks };
      markDirty();
    });
    return h('label', { class: 'pf-check' }, cb, ` ${c.text}`);
  }));
}

function renderLog(l: PropertyLead) {
  const entries = [...(l.log ?? [])].map((e, i) => ({ e, i })).sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i);
  $('ldLog').replaceChildren(...(entries.length ? entries.map(({ e, i }) => {
    const del = h('button', { type: 'button', class: 'inv-btn inv-btn--ghost', 'aria-label': 'Șterge notița' }, '✕');
    del.addEventListener('click', () => {
      if (!current) return;
      current = { ...current, log: (current.log ?? []).filter((_, k) => k !== i) };
      renderLog(current);
      markDirty();
    });
    return h('div', { class: 'ld-logrow' }, h('span', { class: 'ld-logdate' }, fmtDate(e.date)), h('span', {}, e.text), del);
  }) : [h('p', { class: 'inv-muted' }, 'Nicio notiță încă.')]));
}

function renderCalc() {
  const l = readFormQuiet();
  if (!l) return;
  const sqm = pricePerSqm(effectivePrice(l), l.usableArea);
  const disc = discountPct(l.askingPriceEur, l.negotiatedPriceEur);
  $('ldCalc').textContent = [sqm !== null ? `${NF0.format(sqm)} €/mp util` : '', disc !== null ? `reducere ${NF0.format(disc * 100)}%` : ''].filter(Boolean).join(' · ');
  const flags = leadFlags(l, todayIso());
  const box = $('ldFlags');
  box.replaceChildren(...flags.map(f => h('li', {}, f)));
  box.hidden = flags.length === 0;
}

/** readForm without toasts, for the live hints. */
function readFormQuiet(): PropertyLead | null {
  if (!current) return null;
  const l = { ...current };
  const r = l as unknown as Record<string, unknown>;
  for (const k of TEXT_FIELDS) { const v = field(k).value.trim(); if (v) r[k] = v; else delete r[k]; }
  for (const k of NUM_FIELDS) { const v = parseNum(field(k).value); if (v !== undefined && !Number.isNaN(v)) r[k] = v; else delete r[k]; }
  for (const k of BOOL_FIELDS) { const v = field(k).value; if (v) r[k] = v === 'true'; else delete r[k]; }
  return l;
}

function markDirty() {
  dirty = true;
  $('ldDirty').textContent = 'Modificări nesalvate';
}

function openEditor(l: PropertyLead | null) {
  if (dirty && !confirm('Ai modificări nesalvate la lead-ul deschis. Le renunți?')) return;
  const t = todayIso();
  current = l ? structuredClone(l) : { id: newId(), title: '', status: 'nou', createdAt: t, updatedAt: t, nextActionRemind: true };
  fillForm(current);
  renderViewing();
  void showFiles(l ? l.id : null);
  dirty = false;
  $('ldDirty').textContent = l ? `Adăugat ${fmtDate(current.createdAt)} · actualizat ${fmtDate(current.updatedAt)}` : '';
  $('ldEditTitle').textContent = l ? l.title : 'Lead nou';
  $('ldDelete').hidden = !l;
  $('ldAnalyze').hidden = !l;
  $('ldAnalyze').textContent = l?.scenarioId ? 'Deschide în Imobiliare' : 'Analizează în Imobiliare';
  $('ldEditor').hidden = false;
  renderCalc();
  $('ldEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (!l) field('title').focus();
}

function closeEditor() {
  if (dirty && !confirm('Închizi fără să salvezi modificările?')) return;
  dirty = false;
  current = null;
  $('ldEditor').hidden = true;
}

async function submit(ev: SubmitEvent) {
  ev.preventDefault();
  const l = readForm();
  if (!l) return;
  if (!l.title) { toast('Scrie un titlu (ex. „2 camere, zonă, etaj”).', 'err'); field('title').focus(); return; }
  const isNew = !leads().some(x => x.id === l.id);
  if (await save(d => {
    const list = d.propertyLeads ?? [];
    d.propertyLeads = isNew ? [...list, l] : list.map(x => (x.id === l.id ? l : x));
  }, isNew ? 'Lead-ul a fost adăugat.' : 'Lead-ul a fost salvat.')) {
    current = l;
    dirty = false;
    $('ldDirty').textContent = 'Salvat ✓';
    $('ldEditTitle').textContent = l.title;
    $('ldDelete').hidden = false;
    $('ldAnalyze').hidden = false;
    if (isNew) void showFiles(l.id);
    renderList();
  }
}

async function remove() {
  if (!current || !confirm(`Ștergi lead-ul „${current.title}”?`)) return;
  const id = current.id;
  if (await save(d => { d.propertyLeads = (d.propertyLeads ?? []).filter(x => x.id !== id); }, 'Lead-ul a fost șters.')) {
    void deleteAllFiles(id);
    dirty = false;
    closeEditor();
    renderList();
  }
}

/** Creates (once) an opportunity on the Imobiliare page with this apartment's price, then opens that page. */
async function analyze() {
  if (!current) return;
  if (dirty) { toast('Salvează întâi modificările.', 'err'); return; }
  const l = current;
  if (l.scenarioId && loaded?.doc.realEstate?.scenarios.some(s => s.id === l.scenarioId)) { location.href = '/vault/invest/imobiliare/'; return; }
  const price = effectivePrice(l);
  if (!price) { toast('Completează prețul cerut sau negociat.', 'err'); return; }
  const sc: PropertyScenario = {
    id: `r${Date.now().toString(36)}`, name: l.title.slice(0, 160), use: 'home', priceEur: price, purchaseDate: todayIso(),
    downPct: 0.15, costs: [], prepayments: [], status: 'draft', note: 'Creat din Lead-uri apartamente',
  };
  if (await save(d => {
    const re = (d.realEstate ??= { scenarios: [] });
    re.scenarios = [...re.scenarios, sc];
    d.propertyLeads = (d.propertyLeads ?? []).map(x => (x.id === l.id ? { ...x, scenarioId: sc.id } : x));
  }, 'Oportunitatea a fost creată în Imobiliare.')) location.href = '/vault/invest/imobiliare/';
}

function addLog() {
  if (!current) return;
  const text = $<HTMLInputElement>('ldLogText').value.trim();
  const date = $<HTMLInputElement>('ldLogDate').value || todayIso();
  if (!text) return;
  current = { ...current, log: [...(current.log ?? []), { date, text }] };
  $<HTMLInputElement>('ldLogText').value = '';
  renderLog(current);
  markDirty();
}

function downloadCsv() {
  const blob = new Blob([leadsCsv(sortLeads(leads(), 'updated'))], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `lead-uri-${todayIso()}.csv` }) as HTMLAnchorElement;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function wire() {
  for (const id of ['ldSearch', 'ldStatus', 'ldSort']) $(id).addEventListener(id === 'ldSearch' ? 'input' : 'change', renderList);
  $('ldNew').addEventListener('click', () => openEditor(null));
  $('ldCsv').addEventListener('click', downloadCsv);
  form.addEventListener('submit', e => { void submit(e as SubmitEvent); });
  const ignore = (e: Event) => (e.target as HTMLElement).id === 'ldFileInput';
  form.addEventListener('input', e => { if (ignore(e)) return; markDirty(); renderCalc(); });
  form.addEventListener('change', e => { if (ignore(e)) return; markDirty(); renderCalc(); });
  $('ldClose').addEventListener('click', closeEditor);
  $('ldDelete').addEventListener('click', () => { void remove(); });
  $('ldAnalyze').addEventListener('click', () => { void analyze(); });
  $('ldLogAdd').addEventListener('click', addLog);
  $('ldLogText').addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); addLog(); } });
  window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
  $('ldZoneActive').addEventListener('change', () => renderZones(leads()));
  wireFiles();
  wireViewing({ get: () => current, set: l => { current = l; }, dirty: markDirty });
}

(async () => {
  wire();
  try {
    loaded = await loadDoc('data');
    if (!loaded.exists) { $('ldState').textContent = 'Creează întâi fișierul de date din Panou.'; $('ldNew').hidden = true; return; }
    renderList();
    const open = new URLSearchParams(location.search).get('lead');
    if (open) { const l = leads().find(x => x.id === open); if (l) openEditor(l); }
  } catch (e) {
    $('ldState').textContent = (e as Error).message;
  }
})();
