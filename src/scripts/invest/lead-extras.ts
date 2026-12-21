// Lead-uri extras: photos & documents per lead (R2 via /vault/api/invest/leads/), viewing checklist, € / m² per zone.
// Used by leads.ts; the checklist lives in the lead (saved with „Salvează”), files are saved at once.
import { toast } from './common';
import { h } from './dom';
import type { PropertyLead, ViewingCheck } from '../../lib/invest/types';
import { viewingItems, zoneStats, type SqmStat } from '../../lib/invest/leads';
import {
  MAX_LEAD_FILE_BYTES, MAX_FILES_PER_LEAD, PREVIEWABLE, fmtBytes, type LeadFile,
} from '../../lib/invest/lead-files';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const api = (leadId: string, rest = '') => `/vault/api/invest/leads/${encodeURIComponent(leadId)}/files${rest}`;

async function errorOf(res: Response) {
  const b = (await res.json().catch(() => ({}))) as { error?: string };
  return b.error || `Eroare ${res.status}`;
}

// ─────────────── Photos & documents ───────────────

let filesLead: string | null = null;
let files: LeadFile[] = [];
let busy = false;

/** Shows the files of a saved lead (null = new, unsaved lead). */
export async function showFiles(leadId: string | null) {
  filesLead = leadId;
  files = [];
  const input = $<HTMLInputElement>('ldFileInput');
  input.disabled = !leadId;
  $('ldFilesHint').textContent = leadId ? 'Se încarcă…' : 'Salvează întâi lead-ul, apoi poți adăuga poze și documente.';
  $('ldGallery').replaceChildren();
  if (!leadId) return;
  try {
    const res = await fetch(api(leadId), { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(await errorOf(res));
    if (filesLead !== leadId) return;
    files = ((await res.json()) as { files: LeadFile[] }).files;
    renderFiles();
  } catch (e) {
    $('ldFilesHint').textContent = (e as Error).message;
  }
}

function renderFiles() {
  const leadId = filesLead;
  if (!leadId) return;
  const total = files.reduce((a, f) => a + f.size, 0);
  $('ldFilesHint').textContent = files.length
    ? `${files.length} ${files.length === 1 ? 'fișier' : 'fișiere'} · ${fmtBytes(total)}`
    : 'Niciun fișier încă. Poze JPEG / PNG / WebP / HEIC sau PDF, max 10 MB fiecare.';
  $('ldGallery').replaceChildren(...files.map(f => {
    const url = api(leadId, `/${f.id}`);
    const canShow = PREVIEWABLE.includes(f.type) || (f.type === 'image/heic' && f.thumb);
    const tile = canShow
      ? h('img', { src: `${url}?thumb=1`, alt: f.name, loading: 'lazy', decoding: 'async' })
      : h('span', { class: 'ld-file__icon', 'aria-hidden': 'true' }, f.type === 'application/pdf' ? 'PDF' : 'HEIC');
    const del = h('button', { type: 'button', class: 'ld-file__del', 'aria-label': `Șterge ${f.name}`, title: 'Șterge' }, '✕');
    del.addEventListener('click', () => { void removeFile(f); });
    // HEIC opens in few browsers: offer it as a download
    const href = f.type === 'image/heic' ? `${url}?download=1` : url;
    return h('figure', { class: 'ld-file' },
      h('a', { href, target: '_blank', rel: 'noopener', title: `Deschide ${f.name}` }, tile),
      h('figcaption', {}, h('span', {}, f.name), h('small', {}, fmtBytes(f.size))),
      del,
    );
  }));
}

/** A ≤ 480 px JPEG preview, so the gallery doesn't load full photos. null when the browser can't decode it. */
async function makeThumb(file: File): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.78));
  } catch {
    return null;
  }
}

async function upload(list: FileList) {
  const leadId = filesLead;
  if (!leadId || busy) return;
  busy = true;
  const all = [...list];
  let ok = 0;
  try {
    for (const [i, file] of all.entries()) {
      $('ldFilesHint').textContent = `Se încarcă ${i + 1} din ${all.length}: ${file.name}…`;
      if (file.size > MAX_LEAD_FILE_BYTES) { toast(`„${file.name}” are peste 10 MB.`, 'err'); continue; }
      if (files.length >= MAX_FILES_PER_LEAD) { toast(`Maximum ${MAX_FILES_PER_LEAD} fișiere pe lead.`, 'err'); break; }
      const res = await fetch(api(leadId), {
        method: 'POST', body: file,
        headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      });
      if (!res.ok) { toast(`„${file.name}”: ${await errorOf(res)}`, 'err'); continue; }
      const saved = ((await res.json()) as { file: LeadFile }).file;
      if (saved.type.startsWith('image/')) {
        const thumb = await makeThumb(file);
        if (thumb) {
          const t = await fetch(api(leadId, `/${saved.id}/thumb`), { method: 'PUT', body: thumb, headers: { 'Content-Type': 'image/jpeg' } });
          if (t.ok) saved.thumb = true;
        }
      }
      if (filesLead !== leadId) return;
      files = [saved, ...files];
      ok++;
      renderFiles();
    }
    if (ok) toast(ok === 1 ? 'Fișierul a fost încărcat.' : `${ok} fișiere încărcate.`);
  } catch (e) {
    toast((e as Error).message, 'err');
  } finally {
    busy = false;
    $<HTMLInputElement>('ldFileInput').value = '';
    renderFiles();
  }
}

async function removeFile(f: LeadFile) {
  const leadId = filesLead;
  if (!leadId || !confirm(`Ștergi „${f.name}”? Nu se poate anula.`)) return;
  const res = await fetch(api(leadId, `/${f.id}`), { method: 'DELETE' });
  if (!res.ok) { toast(await errorOf(res), 'err'); return; }
  files = files.filter(x => x.id !== f.id);
  renderFiles();
  toast('Fișierul a fost șters.');
}

/** After a lead is deleted: removes its files too. */
export async function deleteAllFiles(leadId: string) {
  const res = await fetch(api(leadId), { method: 'DELETE' }).catch(() => null);
  if (!res?.ok) toast('Lead-ul a fost șters, dar pozele lui nu. Încearcă din nou mai târziu.', 'err');
}

export function wireFiles() {
  $<HTMLInputElement>('ldFileInput').addEventListener('change', e => {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) void upload(input.files);
  });
}

// ─────────────── Viewing checklist ───────────────

interface Ctx { get: () => PropertyLead | null; set: (l: PropertyLead) => void; dirty: () => void }
let ctx: Ctx;
const vid = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function renderViewing() {
  const l = ctx.get();
  if (!l) return;
  const items = viewingItems(l);
  const done = items.filter(i => i.done).length;
  $('ldViewProgress').textContent = `${done} din ${items.length} verificate${l.viewing ? '' : ' · lista implicită'}`;
  $('ldViewing').replaceChildren(...items.map((it, idx) => {
    const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
    cb.checked = !!it.done;
    cb.addEventListener('change', () => update(list => {
      const { done: _old, ...rest } = list[idx];
      list[idx] = cb.checked ? { ...rest, done: true } : rest;
    }));
    const del = h('button', { type: 'button', class: 'inv-btn inv-btn--ghost', 'aria-label': `Scoate din listă: ${it.text}`, title: 'Scoate din listă' }, '✕');
    del.addEventListener('click', () => update(list => { list.splice(idx, 1); }));
    return h('div', { class: 'ld-vrow' }, h('label', { class: 'pf-check' }, cb, ` ${it.text}`), del);
  }));
}

/** Copies the list into the lead (first change), applies the edit, marks the form dirty. */
function update(edit: (list: ViewingCheck[]) => void) {
  const l = ctx.get();
  if (!l) return;
  const list = viewingItems(l).map(i => ({ ...i }));
  edit(list);
  ctx.set({ ...l, viewing: list });
  ctx.dirty();
  renderViewing();
}

function addViewing() {
  const input = $<HTMLInputElement>('ldViewText');
  const text = input.value.trim().slice(0, 300);
  if (!text) return;
  update(list => { list.push({ id: vid(), text }); });
  input.value = '';
}

export function wireViewing(c: Ctx) {
  ctx = c;
  $('ldViewAdd').addEventListener('click', addViewing);
  $('ldViewText').addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); addViewing(); } });
  $('ldViewReset').addEventListener('click', () => {
    const l = ctx.get();
    if (!l?.viewing || !confirm('Revii la lista implicită? Bifele și punctele tale din acest lead se pierd.')) return;
    const next = { ...l };
    delete next.viewing;
    ctx.set(next);
    ctx.dirty();
    renderViewing();
  });
}

// ─────────────── € / m² per zone ───────────────

const cell = (s: SqmStat | null) => (s ? `${NF0.format(s.median)} / ${NF0.format(s.avg)}` : '—');
const span = (s: SqmStat | null) => (s && s.count > 1 ? `${NF0.format(s.min)}–${NF0.format(s.max)}` : '');

export function renderZones(leads: readonly PropertyLead[]) {
  const activeOnly = $<HTMLInputElement>('ldZoneActive').checked;
  const stats = zoneStats(leads, { activeOnly });
  $('ldZoneState').textContent = stats.length
    ? 'Mediană / medie în € pe mp util, din lead-urile tale care au suprafață și preț. Interval = cel mai mic – cel mai mare.'
    : 'Completează zona, suprafața utilă și prețul la câteva lead-uri ca să vezi prețul pe mp pe zone.';
  const head = ['Zonă', 'Lead-uri', 'Cerut: mediană / medie', 'interval', 'Negociat: mediană / medie', 'interval'];
  $('ldZones').replaceChildren(
    h('thead', {}, h('tr', {}, ...head.map((c, i) => h('th', { scope: 'col', class: i ? 'num' : undefined }, c)))),
    h('tbody', {}, ...(stats.length ? stats.map(z => h('tr', {},
      h('th', { scope: 'row' }, z.zone),
      h('td', { class: 'num' }, z.leads),
      h('td', { class: 'num' }, cell(z.asking)), h('td', { class: 'num inv-muted' }, span(z.asking)),
      h('td', { class: 'num' }, cell(z.negotiated)), h('td', { class: 'num inv-muted' }, span(z.negotiated)),
    )) : [h('tr', { class: 'pf-empty' }, h('td', { colspan: String(head.length) }, '—'))])),
  );
}
