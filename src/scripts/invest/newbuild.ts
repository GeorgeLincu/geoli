// /vault/invest/bloc-nou/ — new-build projects: offer maths, developer questions with answers / 🚩, documents, notes.
// Stored in data.json `newBuilds`. Saves by itself (debounced) so answers typed during a meeting aren't lost.
import { loadDoc, saveDoc, type Loaded } from './api';
import { toast } from './common';
import { h, todayIso, fmtDate } from './dom';
import { validateDoc } from '../../lib/invest/validate';
import type { InvestData, NewBuildDoc, NewBuildProject, NewBuildQuestion, NewBuildCategory, NewBuildProjectStatus } from '../../lib/invest/types';
import { NEW_BUILD_CATEGORIES, TRANCHE_KEYS } from '../../lib/invest/types';
import {
  NEW_BUILD_QUESTIONS, NEW_BUILD_DOCS, NB_CATEGORY_LABEL, NB_STATUS_LABEL,
  activeQuestions, projectProgress, newBuildCalc, projectReport, newBuildTranches, upcomingTranches,
} from '../../lib/invest/leads';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('nbForm');
const field = (n: string) => form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const eur = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${NF0.format(n)} €`);
const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let loaded: Loaded<'data'> | null = null;
let current: NewBuildProject | null = null;
let filter: 'all' | 'open' | 'flag' = 'all';
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<unknown> = Promise.resolve();

const doc = (): NewBuildDoc => loaded?.doc.newBuilds ?? { projects: [] };
const questions = () => activeQuestions(doc());

async function persist(mutate: (d: InvestData) => void, ok?: string): Promise<boolean> {
  if (!loaded) return false;
  const next = structuredClone(loaded.doc);
  mutate(next);
  const problems = validateDoc('data', next);
  if (problems.length) { toast(`Date invalide: ${problems.slice(0, 2).join('; ')}`, 'err'); return false; }
  try {
    loaded = await saveDoc('data', loaded, next);
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast((e as Error).message, 'err');
    return false;
  }
}

/** Saves the open project shortly after the last change (one save at a time). */
function scheduleSave() {
  $('nbSaved').textContent = 'Se salvează…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const p = current;
    if (!p) return;
    saving = saving.then(async () => {
      p.updatedAt = todayIso();
      const ok = await persist(d => {
        const nb = (d.newBuilds ??= { projects: [] });
        nb.projects = nb.projects.some(x => x.id === p.id) ? nb.projects.map(x => (x.id === p.id ? structuredClone(p) : x)) : [...nb.projects, structuredClone(p)];
      });
      $('nbSaved').textContent = ok ? `Salvat ✓ ${new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}` : 'Nesalvat — verifică mesajul';
      if (ok) renderList();
    });
  }, 900);
}

// ─── List + comparison ───

function renderList() {
  const projects = doc().projects;
  const qs = questions();
  $('nbState').textContent = projects.length ? '' : 'Niciun proiect încă. Apasă „+ Proiect nou” înainte de prima întâlnire.';
  $('nbCards').replaceChildren(...projects.map(p => {
    const pr = projectProgress(p, qs);
    const c = newBuildCalc(p);
    const bar = h('span');
    bar.style.width = `${pr.total ? Math.round((pr.answered / pr.total) * 100) : 0}%`;
    const card = h('button', { type: 'button', class: 'nb-card', 'aria-pressed': current?.id === p.id ? 'true' : 'false' },
      h('strong', {}, p.name),
      h('small', {}, [p.developer, NB_STATUS_LABEL[p.status], p.meetingDate ? fmtDate(p.meetingDate) : ''].filter(Boolean).join(' · ')),
      h('span', {}, `${pr.answered}/${pr.total} lămurite · 🚩 ${pr.flags} · acte ${pr.docs}/${pr.docsTotal}`),
      h('div', { class: 'nb-bar' }, bar),
      c.total !== null ? h('small', {}, `${eur(c.total)} cu TVA${c.sqmWithVat !== null ? ` · ${eur(c.sqmWithVat)}/mp util` : ''}`) : null,
    );
    card.addEventListener('click', () => open(p));
    return card;
  }));

  const rows: [string, (p: NewBuildProject) => string][] = [
    ['Status', p => NB_STATUS_LABEL[p.status]],
    ['Suprafață utilă', p => (p.usableArea ? `${NF1.format(p.usableArea)} mp` : '—')],
    ['Total cu TVA', p => eur(newBuildCalc(p).total)],
    ['€ / mp util cu TVA', p => eur(newBuildCalc(p).sqmWithVat)],
    ['Plătit înainte de predare', p => eur(newBuildCalc(p).beforeHandover)],
    ['Întrebări lămurite', p => { const x = projectProgress(p, qs); return `${x.answered}/${x.total}`; }],
    ['Semnale 🚩', p => String(projectProgress(p, qs).flags)],
    ['Documente primite', p => { const x = projectProgress(p, qs); return `${x.docs}/${x.docsTotal}`; }],
  ];
  renderUpcoming();
  $('nbCompare').replaceChildren(
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, ''), ...projects.map(p => h('th', { scope: 'col', class: 'num' }, p.name)))),
    h('tbody', {}, ...(projects.length ? rows.map(([label, f]) => h('tr', {}, h('th', { scope: 'row' }, label), ...projects.map(p => h('td', { class: 'num' }, f(p)))))
      : [h('tr', { class: 'pf-empty' }, h('td', {}, 'Adaugă cel puțin un proiect.'))])),
  );
}

/** Unpaid dated tranches of every project still in play. */
function renderUpcoming() {
  const up = upcomingTranches(doc().projects, todayIso());
  $('nbUpState').textContent = up.length
    ? 'Tranșele neplătite cu dată, din toate proiectele (fără cele respinse). Bifează „plătită” în fișa proiectului.'
    : 'Nicio plată programată. Pune datele tranșelor în fișa proiectului, la „Calendarul plăților”.';
  const when = (d: number) => (d === 0 ? 'azi' : d > 0 ? `peste ${d} ${d === 1 ? 'zi' : 'zile'}` : `restantă de ${-d} ${d === -1 ? 'zi' : 'zile'}`);
  $('nbUpcoming').replaceChildren(
    h('thead', {}, h('tr', {}, ...['Data', 'Proiect', 'Tranșă', 'Sumă cu TVA', 'Când'].map((c, i) => h('th', { scope: 'col', class: i >= 3 ? 'num' : undefined }, c)))),
    h('tbody', {}, ...(up.length ? up.map(t => {
      const btn = h('button', { type: 'button', class: 'inv-btn inv-btn--ghost' }, t.projectName);
      btn.addEventListener('click', () => { const p = doc().projects.find(x => x.id === t.projectId); if (p) open(p); });
      return h('tr', {},
        h('td', {}, fmtDate(t.date!)), h('td', {}, btn), h('td', {}, t.label),
        h('td', { class: 'num' }, eur(t.amount)),
        h('td', { class: `num${t.daysLeft <= 7 ? ' nb-due' : ''}` }, when(t.daysLeft)),
      );
    }) : [h('tr', { class: 'pf-empty' }, h('td', { colspan: '5' }, '—'))])),
  );
}

// ─── Editor ───

const TEXT = ['name', 'status', 'developer', 'address', 'link', 'agentName', 'agentContact', 'meetingDate', 'notes'] as const;
const NUM = ['usableArea', 'terraceArea', 'priceNoVatEur', 'parkingNoVatEur'] as const;
/** Percent inputs stored as decimals */
const PCT = ['vatRate', 'parkingVatRate', 'downTotal', 'reservation', 'preContract', 'intermediate', 'fxMargin'] as const;

function parseNum(s: string): number | undefined {
  const t = s.trim().replace(/\s|%/g, '');
  if (!t) return undefined;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
const show = (n: number | undefined) => (n === undefined ? '' : String(Math.round(n * 1e6) / 1e6).replace('.', ','));

function fill(p: NewBuildProject) {
  form.reset();
  for (const k of TEXT) field(k).value = (p[k] as string | undefined) ?? '';
  for (const k of NUM) field(k).value = show(p[k]);
  for (const k of PCT) field(k).value = p[k] !== undefined ? show(p[k]! * 100) : '';
  for (const k of TRANCHE_KEYS) {
    field(`td_${k}`).value = p.trancheDates?.[k] ?? '';
    (field(`tp_${k}`) as HTMLInputElement).checked = !!p.tranchesPaid?.[k];
  }
  field('trancheRemindDays').value = p.trancheRemindDays !== undefined ? String(p.trancheRemindDays) : '';
}

function readInto(p: NewBuildProject) {
  const rec = p as unknown as Record<string, unknown>;
  for (const k of TEXT) {
    const v = field(k).value.trim();
    if (k === 'name') p.name = v || 'Proiect fără nume';
    else if (k === 'status') p.status = v as NewBuildProjectStatus;
    else if (v) rec[k] = v; else delete rec[k];
  }
  for (const k of NUM) { const v = parseNum(field(k).value); if (v !== undefined) rec[k] = v; else delete rec[k]; }
  for (const k of PCT) { const v = parseNum(field(k).value); if (v !== undefined && v <= 100) rec[k] = v / 100; else delete rec[k]; }
  const dates: NonNullable<NewBuildProject['trancheDates']> = {};
  const paid: NonNullable<NewBuildProject['tranchesPaid']> = {};
  for (const k of TRANCHE_KEYS) {
    const d = field(`td_${k}`).value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dates[k] = d;
    if ((field(`tp_${k}`) as HTMLInputElement).checked) paid[k] = true;
  }
  if (Object.keys(dates).length) p.trancheDates = dates; else delete p.trancheDates;
  if (Object.keys(paid).length) p.tranchesPaid = paid; else delete p.tranchesPaid;
  const days = parseNum(field('trancheRemindDays').value);
  if (days !== undefined && days <= 90) p.trancheRemindDays = Math.round(days); else delete p.trancheRemindDays;
}

function renderCalc() {
  if (!current) return;
  const c = newBuildCalc(current);
  const item = (label: string, v: string, warn = false) => h('div', { class: warn ? 'nb-warn' : undefined }, h('dt', {}, label), h('dd', {}, v));
  const vatPct = NF1.format((current.vatRate ?? 0.21) * 100);
  $('nbCalc').replaceChildren(
    item(`Apartament cu TVA (${vatPct}%)`, eur(c.aptWithVat)),
    item('Parcare / boxă cu TVA', eur(c.parkingWithVat || null)),
    item('Total cu TVA', eur(c.total)),
    item('din care TVA', eur(c.vatTotal)),
    item('€ / mp util cu TVA', eur(c.sqmWithVat)),
    item('€ / mp cu terasă, cu TVA', eur(c.sqmTotalWithVat)),
    item(`Plătit ÎNAINTE de predare${c.beforeHandoverPct !== null ? ` (${NF1.format(c.beforeHandoverPct * 100)}%)` : ''}`, eur(c.beforeHandover), (c.beforeHandoverPct ?? 0) > 0.1),
    item('Restul avansului, la predare', eur(c.downAtHandover)),
    item('Pierdere din marja de curs', eur(c.fxLoss), (c.fxLoss ?? 0) > 0),
    ...(c.tranchesTooHigh ? [item('Atenție', 'Tranșele depășesc avansul total țintă', true)] : []),
  );
  const tranches = newBuildTranches(current);
  for (const k of TRANCHE_KEYS) {
    const t = tranches.find(x => x.key === k);
    $(`nbAmt_${k}`).textContent = t ? `${eur(t.amount)}${t.pct !== null ? ` (${NF1.format(t.pct * 100)}%)` : ''}` : '—';
    $(`nbAmt_${k}`).closest('.nb-trow')?.classList.toggle('nb-paid', !!current.tranchesPaid?.[k]);
  }
}

function renderQuestions() {
  if (!current) return;
  const p = current;
  const qs = questions();
  const pr = projectProgress(p, qs);
  $('nbProgress').textContent = `${pr.answered} din ${pr.total} lămurite · 🚩 ${pr.flags} semnale`;
  const bar = $('nbBar').firstElementChild as HTMLElement;
  bar.style.width = `${pr.total ? Math.round((pr.answered / pr.total) * 100) : 0}%`;
  const out: HTMLElement[] = [];
  for (const cat of NEW_BUILD_CATEGORIES) {
    const inCat = qs.filter(q => q.category === cat).filter(q => {
      const st = p.answers[q.id]?.status ?? 'open';
      return filter === 'all' || st === filter;
    });
    if (!inCat.length) continue;
    out.push(h('p', { class: 'nb-cat' }, NB_CATEGORY_LABEL[cat]));
    for (const q of inCat) out.push(questionBox(q));
  }
  $('nbQuestions').replaceChildren(...(out.length ? out : [h('p', { class: 'inv-muted' }, filter === 'flag' ? 'Niciun semnal 🚩.' : 'Toate întrebările sunt lămurite.')]));
}

function questionBox(q: NewBuildQuestion) {
  const p = current!;
  const a = p.answers[q.id] ?? { status: 'open' as const };
  const box = h('div', { class: 'nb-q', 'data-status': a.status });
  const setStatus = (st: 'open' | 'ok' | 'flag') => {
    const prev = p.answers[q.id];
    p.answers[q.id] = { ...(prev ?? {}), status: st };
    if (st === 'open' && !p.answers[q.id].answer) delete p.answers[q.id];
    scheduleSave();
    renderQuestions();
    renderList();
  };
  const btn = (st: 'open' | 'ok' | 'flag', label: string) => {
    const b = h('button', { type: 'button', class: 'inv-btn', 'aria-pressed': a.status === st ? 'true' : 'false' }, label);
    b.addEventListener('click', () => setStatus(st));
    return b;
  };
  const ta = h('textarea', { class: 'pf-input', rows: '2', maxlength: '10000', placeholder: 'Răspunsul primit', 'aria-label': `Răspuns: ${q.title}` }) as HTMLTextAreaElement;
  ta.value = a.answer ?? '';
  ta.addEventListener('input', () => {
    const v = ta.value;
    const prev = p.answers[q.id] ?? { status: 'open' as const };
    p.answers[q.id] = { ...prev, answer: v || undefined };
    if (!v) delete p.answers[q.id].answer;
    if (!v && p.answers[q.id].status === 'open') delete p.answers[q.id];
    scheduleSave();
  });
  box.append(h('p', {}, q.title), q.why ? h('small', {}, q.why) : '',
    h('div', { class: 'nb-q__btns' }, btn('open', 'Nelămurit'), btn('ok', '✓ Lămurit'), btn('flag', '🚩 Semnal')), ta);
  return box;
}

function renderDocs() {
  if (!current) return;
  const p = current;
  $('nbDocs').replaceChildren(...NEW_BUILD_DOCS.map(d => {
    const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = !!p.docs?.[d.id];
    cb.addEventListener('change', () => {
      const docs = { ...(p.docs ?? {}) };
      if (cb.checked) docs[d.id] = true; else delete docs[d.id];
      p.docs = docs;
      scheduleSave();
      renderList();
    });
    return h('label', { class: 'pf-check' }, cb, ` ${d.text}`);
  }));
}

function open(p: NewBuildProject) {
  current = structuredClone(p);
  fill(current);
  $('nbEditTitle').textContent = current.name;
  $('nbSaved').textContent = `Actualizat ${fmtDate(current.updatedAt)}`;
  $('nbEditor').hidden = false;
  renderCalc();
  renderQuestions();
  renderDocs();
  renderList();
  $('nbEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function createProject() {
  const p: NewBuildProject = { id: newId('p'), name: 'Proiect nou', status: 'de_vizitat', answers: {}, vatRate: 0.21, updatedAt: todayIso() };
  if (await persist(d => { const nb = (d.newBuilds ??= { projects: [] }); nb.projects = [...nb.projects, p]; }, 'Proiectul a fost creat.')) {
    open(p);
    (field('name') as HTMLInputElement).select();
  }
}

async function deleteProject() {
  if (!current || !confirm(`Ștergi proiectul „${current.name}” cu toate răspunsurile?`)) return;
  const id = current.id;
  clearTimeout(saveTimer);
  await saving;
  if (await persist(d => { if (d.newBuilds) d.newBuilds.projects = d.newBuilds.projects.filter(x => x.id !== id); }, 'Proiectul a fost șters.')) {
    current = null;
    $('nbEditor').hidden = true;
    renderList();
  }
}

async function copyReport() {
  if (!current) return;
  const text = projectReport(current, questions(), n => eur(n));
  try {
    await navigator.clipboard.writeText(text);
    toast('Raportul a fost copiat. Îl poți lipi în WhatsApp sau e-mail.');
  } catch {
    toast('Nu am putut copia automat. Folosește „Tipărește / PDF”.', 'err');
  }
}

// ─── Question list (template) ───

function renderTemplate() {
  const nb = doc();
  const hidden = new Set(nb.hiddenQuestions ?? []);
  const row = (q: NewBuildQuestion, custom: boolean) => {
    const isHidden = hidden.has(q.id);
    const b = h('button', { type: 'button', class: 'inv-btn' }, custom ? 'Șterge' : isHidden ? 'Arată' : 'Ascunde');
    b.addEventListener('click', () => {
      void persist(d => {
        const t = (d.newBuilds ??= { projects: [] });
        if (custom) t.customQuestions = (t.customQuestions ?? []).filter(x => x.id !== q.id);
        else {
          const set = new Set(t.hiddenQuestions ?? []);
          if (set.has(q.id)) set.delete(q.id); else set.add(q.id);
          t.hiddenQuestions = [...set];
        }
      }).then(ok => { if (ok) { renderTemplate(); renderQuestions(); renderList(); } });
    });
    return h('div', { class: `nb-tpl-row${isHidden ? ' is-hidden' : ''}` }, h('span', {}, `${NB_CATEGORY_LABEL[q.category].split(' ')[0]} ${q.title}${custom ? ' (a mea)' : ''}`), b);
  };
  $('nbTpl').replaceChildren(...NEW_BUILD_QUESTIONS.map(q => row(q, false)), ...(nb.customQuestions ?? []).map(q => row(q, true)));
}

async function addQuestion(ev: SubmitEvent) {
  ev.preventDefault();
  const f = ev.target as HTMLFormElement;
  const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement).value.trim();
  const title = val('title');
  if (!title) { toast('Scrie întrebarea.', 'err'); return; }
  const q: NewBuildQuestion = { id: newId('c'), category: val('category') as NewBuildCategory, title };
  if (val('why')) q.why = val('why');
  if (await persist(d => { const t = (d.newBuilds ??= { projects: [] }); t.customQuestions = [...(t.customQuestions ?? []), q]; }, 'Întrebarea a fost adăugată la toate proiectele.')) {
    f.reset();
    renderTemplate();
    renderQuestions();
    renderList();
  }
}

// ─── Start ───

function wire() {
  $('nbNew').addEventListener('click', () => { void createProject(); });
  form.addEventListener('input', ev => {
    if (!current) return;
    if ((ev.target as HTMLElement).closest('#nbQuestions, #nbDocs')) return;
    readInto(current);
    $('nbEditTitle').textContent = current.name;
    renderCalc();
    scheduleSave();
  });
  form.addEventListener('change', ev => {
    if (!current || (ev.target as HTMLElement).closest('#nbQuestions, #nbDocs')) return;
    readInto(current);
    scheduleSave();
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('#nbFilter button')) {
    b.addEventListener('click', () => {
      filter = b.dataset.f as typeof filter;
      for (const x of document.querySelectorAll<HTMLButtonElement>('#nbFilter button')) x.setAttribute('aria-pressed', String(x === b));
      renderQuestions();
    });
  }
  $('nbReport').addEventListener('click', () => { void copyReport(); });
  $('nbPrint').addEventListener('click', () => window.print());
  $('nbDelete').addEventListener('click', () => { void deleteProject(); });
  $('nbClose').addEventListener('click', () => { current = null; $('nbEditor').hidden = true; renderList(); });
  $<HTMLFormElement>('nbTplForm').addEventListener('submit', e => { void addQuestion(e as SubmitEvent); });
  window.addEventListener('beforeunload', e => { if ($('nbSaved').textContent === 'Se salvează…') e.preventDefault(); });
}

(async () => {
  wire();
  try {
    loaded = await loadDoc('data');
    if (!loaded.exists) { $('nbState').textContent = 'Creează întâi fișierul de date din Panou.'; $('nbNew').hidden = true; return; }
    renderList();
    renderTemplate();
  } catch (e) {
    $('nbState').textContent = (e as Error).message;
  }
})();
