// /vault/invest/date/ — export, restore from an export file or from an automatic backup (Phase 8).
// The Worker (worker/backup.ts) validates everything again; this page only shows the preview and asks to confirm.
import { toast, fmtDateTime } from './common';
import { h } from './dom';
import type { PreviewEntry, RestorePlan } from '../../lib/invest/backup';
import { apiFetch } from './api-fetch';

interface ListResponse {
  groups: Record<string, { files: number; bytes: number }>;
  backups: { path: string; label: string; target: string; at: string | null; size: number }[];
}
type Preview = RestorePlan & { source: string; exportedAt: string };
type Body = { kind: 'file'; text: string; name: string } | { kind: 'backup'; path: string; label: string };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PAGE = 25;

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

const STATUS: Record<PreviewEntry['status'], string> = {
  new: 'nou', changed: 'se înlocuiește', same: 'identic', invalid: 'invalid — oprește restaurarea', skipped: 'ignorat',
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(`/vault/api/invest/backup${path}`, { cache: 'no-store', ...init });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const msg = res.status === 404 && !body.error ? 'Sesiunea a expirat sau nu ai acces. Reîncarcă pagina.' : body.error || `Eroare ${res.status}`;
    throw Object.assign(new Error(msg), { body });
  }
  return body;
}

const post = <T>(path: string, body: Body) => api<T>(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: body.kind === 'file' ? body.text : JSON.stringify({ backup: body.path }),
});

// ─── Export ───

let exportBound = false;
function bindExport(groups: ListResponse['groups']) {
  for (const el of document.querySelectorAll<HTMLElement>('[data-bk-size]')) {
    const g = groups[el.dataset.bkSize!];
    el.textContent = g ? `(${g.files} fișiere, ${size(g.bytes)})` : '(nimic încă)';
  }
  const link = $<HTMLAnchorElement>('bkExport');
  const update = () => {
    const inc = [...document.querySelectorAll<HTMLInputElement>('input[name="include"]:checked')].map(c => c.value);
    link.href = `/vault/api/invest/backup/export${inc.length ? `?include=${inc.join(',')}` : ''}`;
  };
  if (!exportBound) document.querySelectorAll('input[name="include"]').forEach(c => c.addEventListener('change', update));
  exportBound = true;
  update();
}

// ─── Preview + restore ───

let pending: Body | null = null;

function showPreview(p: Preview, body: Body) {
  pending = body;
  const box = $('bkPreview');
  const when = p.exportedAt ? ` din ${fmtDateTime(p.exportedAt)}` : '';
  $('bkPrevSource').textContent = body.kind === 'file' ? `${p.source} „${body.name}”${when}.` : `${body.label}${when}.`;
  $<HTMLTableElement>('bkPrevTable').tBodies[0].replaceChildren(...p.entries.map(e => h('tr', {},
    h('td', {}, e.label, h('div', { class: 'pf-note' }, e.path)),
    h('td', {}, h('span', { class: `bk-status bk-status--${e.status}` }, STATUS[e.status])),
    h('td', { 'data-amount': '' }, e.now ?? (e.status === 'new' ? 'nu există' : '')),
    h('td', { 'data-amount': '' }, e.problems?.length ? h('span', { class: 'bk-problems' }, e.problems.join('; ')) : e.next ?? ''),
  )));
  const n = p.writes.length;
  $('bkPrevSummary').textContent = p.invalid
    ? `${p.invalid} fișier(e) invalide: restaurarea nu e posibilă. Nu s-a schimbat nimic.`
    : n ? `Se vor scrie ${n} fișier(e); ${p.unchanged} sunt identice. Fișierele care nu apar aici rămân neschimbate.`
      : 'Nimic de schimbat: datele de acum sunt identice cu copia.';
  const btn = $<HTMLButtonElement>('bkRestore');
  btn.disabled = !!p.invalid || !n;
  btn.hidden = !n && !p.invalid;
  box.hidden = false;
  box.focus();
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function hidePreview() {
  pending = null;
  $('bkPreview').hidden = true;
  $<HTMLInputElement>('bkFile').value = '';
}

async function preview(body: Body) {
  try { showPreview(await post<Preview>('/preview', body), body); } catch (e) { toast((e as Error).message, 'err'); }
}

async function restore() {
  if (!pending) return;
  const n = $<HTMLTableElement>('bkPrevTable').querySelectorAll('.bk-status--changed, .bk-status--new').length;
  if (!confirm(`Restaurezi ${n} fișier(e)? Versiunea de acum se salvează întâi ca punct de restaurare, deci poți reveni.`)) return;
  const btn = $<HTMLButtonElement>('bkRestore');
  btn.disabled = true;
  try {
    const r = await post<{ written: string[]; restorePoint: string | null }>('/restore', pending);
    hidePreview();
    toast(`Restaurat: ${r.written.length} fișier(e).${r.restorePoint ? ' Versiunea anterioară e în lista de copii („Punct de restaurare”).' : ''}`);
    document.dispatchEvent(new CustomEvent('bk:changed')); // reloads this list and the change history (history.ts)
  } catch (e) {
    toast((e as Error).message, 'err');
    btn.disabled = false;
  }
}

// ─── Backup list ───

let all: ListResponse['backups'] = [];
let shown = PAGE;

function renderList() {
  const rows = all.slice(0, shown).map(b => {
    const btn = h('button', { class: 'inv-btn', type: 'button' }, 'Vezi ce s-ar schimba');
    btn.addEventListener('click', () => void preview({ kind: 'backup', path: b.path, label: b.label }));
    return h('tr', {},
      h('td', {}, b.at ? fmtDateTime(b.at) : '—'),
      h('td', {}, b.label),
      h('td', { class: 'num' }, size(b.size)),
      h('td', {}, btn));
  });
  $<HTMLTableElement>('bkTable').tBodies[0].replaceChildren(...rows);
  $('bkTable').hidden = !all.length;
  $('bkMore').hidden = shown >= all.length;
  $('bkListState').textContent = all.length
    ? `${all.length} copii (cele mai noi întâi). Se păstrează ultimele 50 pentru fiecare document, 20 pentru fiecare instantaneu și 10 puncte de restaurare.`
    : 'Încă nu există copii: se fac automat la fiecare salvare.';
}

async function loadList() {
  try {
    const r = await api<ListResponse>('');
    all = r.backups;
    renderList();
    bindExport(r.groups);
  } catch (e) {
    $('bkListState').textContent = (e as Error).message;
  }
}

function init() {
  $('bkMore').addEventListener('click', () => { shown += PAGE; renderList(); });
  $('bkCancel').addEventListener('click', hidePreview);
  $('bkRestore').addEventListener('click', () => void restore());
  // "Restaurează această versiune" in the change history (history.ts)
  document.addEventListener('bk:preview', e => {
    const d = (e as CustomEvent<{ path: string; label: string }>).detail;
    void preview({ kind: 'backup', path: d.path, label: d.label });
  });
  document.addEventListener('bk:changed', () => void loadList());
  $<HTMLInputElement>('bkFile').addEventListener('change', async e => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) { toast('Fișierul e prea mare (max. 30 MB).', 'err'); return; }
    await preview({ kind: 'file', text: await file.text(), name: file.name });
  });
  void loadList();
}

init();
