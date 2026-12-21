// /vault/invest/date/ — "Istoric modificări": what each save changed, undo of the latest change (wave 3, item 9).
// The diff is computed by the Worker (GET /vault/api/invest/backup/history, logic in src/lib/invest/history.ts), one page
// at a time. Undo and "restore this version" reuse the restore endpoint (restore point first); undo also sends the ETag
// it described, so a save made meanwhile (e.g. in another tab) is never overwritten blindly.
// backup.ts shows the preview for "restore this version" (event bk:preview); both reload on bk:changed.
import { toast } from './common';
import { h } from './dom';
import type { DocDiff, GroupChange } from '../../lib/invest/history';

interface Entry { path: string; at: string | null; size: number; by: string; diff: DocDiff }
interface HistoryResponse {
  doc: string;
  total: number;
  offset: number;
  items: Entry[];
  current?: { exists: boolean; etag: string | null; at: string | null };
  unrecorded?: DocDiff | null;
  undo?: (Omit<Entry, 'diff'> & { diff: DocDiff }) | null;
}

const PAGE = 8;
const DOC_LABEL: Record<string, string> = { data: 'Date', 'tax-rules': 'Reguli fiscale', ips: 'IPS' };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let doc = 'data';
let loaded = 0;
let total = 0;
let state: HistoryResponse | null = null;
let busy = false;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(res.status === 404 && !body.error ? 'Sesiunea a expirat sau nu ai acces. Reîncarcă pagina.' : body.error || `Eroare ${res.status}`);
  return body;
}

// With seconds: several saves can fall in the same minute
const fmtWhen = new Intl.DateTimeFormat('ro-RO', { dateStyle: 'short', timeStyle: 'medium' });
const when = (iso: string | null) => (iso ? fmtWhen.format(new Date(iso)) : '—');

function groupDetail(g: GroupChange): HTMLElement {
  const KIND = { added: 'nou', removed: 'șters', changed: 'modificat' } as const;
  const list = h('ul', { class: 'hi-items' }, ...g.items.map(it => h('li', { class: `hi-item hi-item--${it.kind}` },
    h('span', { class: 'hi-kind' }, KIND[it.kind]), ' ', it.name === g.label ? '' : h('strong', {}, it.name),
    it.fields?.length ? h('ul', { class: 'hi-fields' }, ...it.fields.map(f => h('li', {},
      h('span', { class: 'hi-field' }, f.field), ': ',
      h('span', { class: 'hi-old', 'data-amount': '' }, f.before), ' → ',
      h('span', { class: 'hi-new', 'data-amount': '' }, f.after),
    )), it.moreFields ? h('li', { class: 'inv-muted' }, `și încă ${it.moreFields} câmpuri`) : null) : null,
  )), g.more ? h('li', { class: 'inv-muted' }, `și încă ${g.more}`) : null);
  return h('div', { class: 'hi-group' }, h('h4', { class: 'hi-group-title' }, g.label), list);
}

function detail(d: DocDiff): HTMLElement | null {
  if (!d.groups.length) return null;
  return h('details', { class: 'hi-detail' }, h('summary', {}, 'Detalii'), ...d.groups.map(groupDetail));
}

function row(e: Entry, index: number): HTMLElement {
  const restoreBtn = h('button', { class: 'inv-btn', type: 'button' }, 'Restaurează această versiune');
  restoreBtn.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('bk:preview', { detail: { path: e.path, label: `${DOC_LABEL[doc]} — versiune păstrată` } }));
  });
  const latest = index === 0 && !state?.unrecorded;
  return h('li', { class: 'hi-row' },
    h('div', { class: 'hi-head' },
      h('span', { class: 'hi-when' }, when(e.at)),
      e.by === 'restore' ? h('span', { class: 'hi-badge' }, 'restaurare') : null,
      latest ? h('span', { class: 'hi-badge hi-badge--now' }, 'versiunea de acum') : null),
    h('p', { class: `hi-summary${e.diff.empty ? ' inv-muted' : ''}` }, e.diff.summary),
    detail(e.diff),
    latest ? null : h('div', { class: 'hi-actions' }, restoreBtn));
}

function renderUndo() {
  const btn = $<HTMLButtonElement>('hiUndo');
  const note = $('hiUndoNote');
  const u = state?.undo;
  btn.disabled = !u || busy;
  note.textContent = u
    ? `Anulează: ${u.diff.summary}. Datele revin la versiunea din ${when(u.at)}.`
    : 'Nu există o versiune anterioară la care să revii.';
}

function render(append: Entry[]) {
  const list = $('hiList');
  if (!loaded) {
    list.replaceChildren();
    if (state?.unrecorded) {
      list.append(h('li', { class: 'hi-row' },
        h('div', { class: 'hi-head' }, h('span', { class: 'hi-when' }, when(state.current?.at ?? null)), h('span', { class: 'hi-badge hi-badge--now' }, 'versiunea de acum')),
        h('p', { class: 'hi-summary' }, `${state.unrecorded.summary} (scris fără copie automată, de exemplu de o restaurare mai veche)`),
        detail(state.unrecorded)));
    }
  }
  append.forEach((e, i) => list.append(row(e, loaded + i)));
  loaded += append.length;
  $('hiMore').hidden = loaded >= total;
  $('hiState').textContent = total
    ? `${total} versiuni păstrate pentru „${DOC_LABEL[doc]}” (cele mai noi întâi). Fiecare rând arată ce s-a schimbat față de versiunea dinainte.`
    : `Încă nu există copii pentru „${DOC_LABEL[doc]}”: se fac automat la fiecare salvare.`;
}

async function load(reset: boolean) {
  if (reset) { loaded = 0; state = null; renderUndo(); $('hiState').textContent = 'Se încarcă…'; $('hiList').replaceChildren(); }
  const btn = $<HTMLButtonElement>('hiMore');
  btn.disabled = true;
  try {
    const r = await getJson<HistoryResponse>(`/vault/api/invest/backup/history?doc=${encodeURIComponent(doc)}&offset=${loaded}&limit=${PAGE}`);
    if (reset) state = r;
    total = r.total;
    render(r.items);
    renderUndo();
  } catch (e) {
    $('hiState').textContent = (e as Error).message;
  } finally {
    btn.disabled = false;
  }
}

async function undo() {
  const u = state?.undo;
  const etag = state?.current?.etag;
  if (!u || !etag || busy) return;
  if (!confirm(`Anulezi ultima modificare din „${DOC_LABEL[doc]}”?\n\nSe anulează: ${u.diff.summary}.\nDatele revin la versiunea din ${when(u.at)}.\n\nVersiunea de acum se salvează întâi ca punct de restaurare, deci poți reveni.`)) return;
  busy = true;
  renderUndo();
  try {
    await getJson('/vault/api/invest/backup/restore', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backup: u.path, ifMatch: etag }),
    });
    toast('Ultima modificare a fost anulată.');
    document.dispatchEvent(new CustomEvent('bk:changed'));
  } catch (e) {
    toast((e as Error).message, 'err');
    void load(true); // e.g. saved meanwhile in another tab: show the history as it is now
  } finally {
    busy = false;
    renderUndo();
  }
}

function init() {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-hi-doc]')];
  for (const t of tabs) {
    t.addEventListener('click', () => {
      doc = t.dataset.hiDoc!;
      for (const o of tabs) o.setAttribute('aria-pressed', String(o === t));
      void load(true);
    });
  }
  $('hiMore').addEventListener('click', () => void load(false));
  $('hiUndo').addEventListener('click', () => void undo());
  document.addEventListener('bk:changed', () => void load(true));
  void load(true);
}

init();
