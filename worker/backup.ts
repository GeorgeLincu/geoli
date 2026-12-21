// Export, restore and backup list for /vault/invest/ (Phase 8, owner only; routed from invest.ts).
//
//   GET  /vault/api/invest/backup                       → backups in invest/backups/ + what an export would contain
//   GET  /vault/api/invest/backup/export?include=a,b    → download one JSON with every invest/ document
//                                                          (include: market, state, backups; docs are always in)
//   POST /vault/api/invest/backup/preview               → what a restore would change (body: an export, or {backup: path})
//   POST /vault/api/invest/backup/restore               → same body; saves a restore point first, then writes
//                                                          (optional ifMatch: ETag the page saw, for "undo")
//   GET  /vault/api/invest/backup/history?doc=data&offset=0&limit=8
//                                                        → kept copies of one document, newest first, each with what
//                                                          changed versus the copy before it; offset 0 adds "undo"
//
// Paths in requests and answers are relative to invest/. Nothing outside invest/ can be read or written here:
// every path goes through classifyPath() (fixed patterns, no "..").
import type { Env } from './index';
import { error, json, respond, sameEtag } from './http';
import { INVEST_PREFIX as P, listKeys, pruneOldest } from './store';
import {
  EXPORT_GROUPS, MAX_IMPORT_BYTES, MAX_EXPORT_BYTES, RESTORE_POINTS_KEPT,
  classifyPath, parseExport, planRestore, exportText, backupTarget, stampToIso, isoToStamp, restoreOrder,
  type ExportGroup, type ExportFile,
} from '../src/lib/invest/backup';
import { validateAlertSettings } from '../src/lib/invest/alerts';
import { validateMonthlySettings } from '../src/lib/invest/monthly';
import { diffDocs } from '../src/lib/invest/history';
import { DOC_NAMES, type DocName } from '../src/lib/invest/types';

const RESTORE_PREFIX = `${P}backups/restore/`;
/** Same as worker/invest.ts: copies kept per document */
const BACKUPS_KEPT = 50;
const HISTORY_PAGE_MAX = 20;

async function readText(env: Env, key: string) {
  const obj = await env.VAULT.get(key);
  return obj ? obj.text() : null;
}

export async function handleBackupApi(request: Request, env: Env, sub: string, url: URL): Promise<Response> {
  const method = request.method;

  if (sub === '' && method === 'GET') {
    const all = await listKeys(env, P);
    const groups: Record<string, { files: number; bytes: number }> = {};
    const backups: { path: string; label: string; target: string; at: string | null; size: number }[] = [];
    for (const o of all) {
      const path = o.key.slice(P.length);
      const k = classifyPath(path);
      if (!k) continue;
      const g = (groups[k.group] ??= { files: 0, bytes: 0 });
      g.files++; g.bytes += o.size;
      const target = backupTarget(path);
      if (!target) continue;
      const stamp = path.slice(path.lastIndexOf('/') + 1, -5);
      backups.push({
        path, target, size: o.size, at: stampToIso(stamp) ?? o.uploaded.toISOString(),
        label: target === 'bundle' ? 'Punct de restaurare (înainte de o restaurare)' : classifyPath(target)?.label ?? target,
      });
    }
    backups.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
    return json({ groups, backups: backups.slice(0, 500) });
  }

  if (sub === 'history' && method === 'GET') return history(env, url);

  if (sub === 'export' && method === 'GET') {
    const asked = (url.searchParams.get('include') || '').split(',');
    const groups = EXPORT_GROUPS.filter(g => g === 'docs' || asked.includes(g));
    const keys = (await listKeys(env, P)).filter(o => {
      const k = classifyPath(o.key.slice(P.length));
      return k && groups.includes(k.group);
    });
    const total = keys.reduce((s, o) => s + o.size, 0);
    if (total > MAX_EXPORT_BYTES) return error(413, 'Exportul ar fi prea mare — debifează copiile de siguranță sau datele de piață.');
    const files: [string, string][] = [];
    for (const o of keys.sort((a, b) => a.key.localeCompare(b.key))) {
      const text = await readText(env, o.key);
      if (text === null) continue;
      try { JSON.parse(text); } catch { continue; } // a broken file would make the whole export unreadable
      files.push([o.key.slice(P.length), text]);
    }
    const now = new Date().toISOString();
    return respond(exportText(files, groups, now), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="investitii-${now.slice(0, 10)}.json"`,
      },
    });
  }

  if ((sub === 'preview' || sub === 'restore') && method === 'POST') {
    const source = await readSource(request, env);
    if (source instanceof Response) return source;
    // "Undo" sends the ETag of the document it described: refuse if it was saved again since
    if (sub === 'restore' && source.ifMatch !== undefined) {
      const paths = Object.keys(source.files);
      const head = paths.length === 1 ? await env.VAULT.head(P + paths[0]) : null;
      if (!head || !sameEtag(source.ifMatch, head.httpEtag)) {
        return error(412, 'Datele s-au schimbat între timp (poate din altă filă). Reîncarcă pagina și încearcă din nou.');
      }
    }
    const current: Record<string, string | null> = {};
    await Promise.all(Object.keys(source.files).map(async path => {
      const k = classifyPath(path);
      current[path] = k?.restorable ? await readText(env, P + path) : null;
    }));
    const plan = planRestore(source.files, current);
    if (sub === 'preview') return json({ source: source.label, exportedAt: source.exportedAt, ...plan });

    // All or nothing: a file that fails validation stops the whole restore (the preview lists it)
    if (plan.invalid) return json({ error: 'Exportul conține fișiere invalide; nu s-a scris nimic.', ...plan }, 422);
    if (!plan.writes.length) return json({ ok: true, written: [], restorePoint: null, ...plan });
    // Restore point: the current versions of every file about to change, as an export (restorable the same way)
    const existing = plan.writes.filter(p => current[p] !== null);
    let restorePoint: string | null = null;
    if (existing.length) {
      const now = new Date().toISOString();
      restorePoint = `backups/restore/${isoToStamp(now)}.json`;
      const groups = [...new Set(existing.map(p => classifyPath(p)!.group))] as ExportGroup[];
      await env.VAULT.put(P + restorePoint, exportText(existing.map(p => [p, current[p]!]), groups, now), {
        httpMetadata: { contentType: 'application/json' },
      });
      await pruneOldest(env, RESTORE_PREFIX, RESTORE_POINTS_KEPT);
    }
    const written: string[] = [];
    for (const path of restoreOrder(plan.writes)) {
      let value = source.files[path];
      // Store the normalised form of the e-mail settings, as their own save endpoints do
      if (path === 'alerts.json') value = validateAlertSettings(value).settings;
      if (path === 'monthly.json') value = validateMonthlySettings(value).settings;
      const text = JSON.stringify(value);
      await env.VAULT.put(P + path, text, { httpMetadata: { contentType: 'application/json' } });
      // A restored document also gets a kept copy, like a save, so the history shows it and it can be undone
      const doc = /^(data|tax-rules|ips)\.json$/.exec(path)?.[1];
      if (doc) await keepCopy(env, doc, text, 'restore');
      written.push(path);
    }
    return json({ ok: true, written, restorePoint, ...plan });
  }

  return error(404, 'Not found');
}

/** The files to restore: an uploaded export, or one backup file named by its path ({ backup: "backups/…" }). */
async function readSource(request: Request, env: Env): Promise<Response | { files: Record<string, unknown>; label: string; exportedAt: string; ifMatch?: string }> {
  if (!(request.headers.get('Content-Type') || '').includes('application/json')) return error(415, 'JSON expected');
  const length = Number(request.headers.get('Content-Length') || NaN);
  if (Number.isFinite(length) && length > MAX_IMPORT_BYTES) return error(413, 'Fișierul e prea mare (max. 30 MB).');
  const text = await request.text();
  if (text.length > MAX_IMPORT_BYTES) return error(413, 'Fișierul e prea mare (max. 30 MB).');
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: 'Fișierul nu este JSON valid.' }, 400); }

  const backup = (body as { backup?: unknown } | null)?.backup;
  if (typeof backup === 'string') {
    const target = backupTarget(backup);
    if (!target) return error(404, 'Copia de siguranță nu există.');
    const stored = await readText(env, P + backup);
    if (stored === null) return error(404, 'Copia de siguranță nu există.');
    let value: unknown;
    try { value = JSON.parse(stored); } catch { return json({ error: 'Copia de siguranță e deteriorată.' }, 422); }
    const at = stampToIso(backup.slice(backup.lastIndexOf('/') + 1, -5)) ?? '';
    const ifMatch = (body as { ifMatch?: unknown }).ifMatch;
    if (target !== 'bundle') {
      return { files: { [target]: value }, label: classifyPath(target)?.label ?? target, exportedAt: at, ...(typeof ifMatch === 'string' ? { ifMatch } : {}) };
    }
    const parsed = parseExport(value);
    if (!parsed.file) return json({ error: parsed.problems[0] }, 422);
    return { files: parsed.file.files, label: 'Punct de restaurare', exportedAt: at };
  }

  const parsed = parseExport(body);
  if (!parsed.file) return json({ error: parsed.problems[0] }, 422);
  const file: ExportFile = parsed.file;
  return { files: file.files, label: 'Fișier de export', exportedAt: file.exportedAt };
}

/** Writes a kept copy of a document (as a save does in worker/invest.ts) and prunes to the newest BACKUPS_KEPT. */
async function keepCopy(env: Env, doc: string, text: string, by: string) {
  const prefix = `${P}backups/${doc}/`;
  await env.VAULT.put(`${prefix}${isoToStamp(new Date().toISOString())}.json`, text, {
    httpMetadata: { contentType: 'application/json' }, customMetadata: { by },
  });
  await pruneOldest(env, prefix, BACKUPS_KEPT);
}

const parse = (t: string | null): unknown => { if (t === null) return null; try { return JSON.parse(t); } catch { return undefined; } };

/** Kept copies of one document, newest first, with what each save changed (one page; texts are read lazily). */
async function history(env: Env, url: URL): Promise<Response> {
  const doc = url.searchParams.get('doc') || 'data';
  if (!(DOC_NAMES as readonly string[]).includes(doc)) return error(404, 'Not found');
  const offset = Math.max(0, Math.floor(Number(url.searchParams.get('offset')) || 0));
  const limit = Math.min(HISTORY_PAGE_MAX, Math.max(1, Math.floor(Number(url.searchParams.get('limit')) || 8)));
  const prefix = `${P}backups/${doc}/`;

  const keys: { key: string; size: number; by: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.VAULT.list({ prefix, cursor, include: ['customMetadata'] });
    for (const o of page.objects) keys.push({ key: o.key, size: o.size, by: o.customMetadata?.by ?? 'save' });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  keys.sort((a, b) => b.key.localeCompare(a.key)); // stamps sort chronologically → newest first

  const texts = new Map<number, string | null>();
  const textAt = async (i: number) => {
    if (i >= keys.length) return null;
    if (!texts.has(i)) texts.set(i, await readText(env, keys[i].key));
    return texts.get(i)!;
  };
  // The page plus the copy just before its last item (to compare with)
  await Promise.all(Array.from({ length: Math.min(limit + 1, Math.max(0, keys.length - offset)) }, (_, j) => textAt(offset + j)));

  const entry = (i: number) => {
    const k = keys[i];
    const path = k.key.slice(P.length);
    return { path, at: stampToIso(path.slice(path.lastIndexOf('/') + 1, -5)), size: k.size, by: k.by };
  };
  const items = [];
  for (let i = offset; i < Math.min(keys.length, offset + limit); i++) {
    const after = parse(texts.get(i) ?? null);
    const before = i + 1 < keys.length ? parse(texts.get(i + 1) ?? null) : null;
    const diff = after === undefined || before === undefined
      ? { groups: [], summary: 'copie deteriorată (nu poate fi comparată)', empty: true }
      : diffDocs(doc as DocName, before, after);
    items.push({ ...entry(i), diff });
  }

  let current: { exists: boolean; etag: string | null; at: string | null } | undefined;
  let unrecorded: ReturnType<typeof diffDocs> | null = null;
  let undo: (ReturnType<typeof entry> & { diff: ReturnType<typeof diffDocs> }) | null = null;
  if (offset === 0) {
    const obj = await env.VAULT.get(`${P}${doc}.json`);
    const curText = obj ? await obj.text() : null;
    current = { exists: !!obj, etag: obj?.httpEtag ?? null, at: obj?.uploaded.toISOString() ?? null };
    const newest = await textAt(0);
    if (curText !== null && newest !== null && curText !== newest) {
      const d = diffDocs(doc as DocName, parse(newest) ?? null, parse(curText));
      if (!d.empty) unrecorded = d;
    }
    // Usually index 1; read further only when copies are identical to the current document
    let idx = -1;
    for (let i = 0; curText !== null && i < keys.length; i++) {
      const t = await textAt(i);
      if (t !== null && t !== curText) { idx = i; break; }
    }
    if (idx >= 0 && curText !== null) {
      const target = parse(texts.get(idx) ?? null);
      if (target !== undefined && target !== null) undo = { ...entry(idx), diff: diffDocs(doc as DocName, target, parse(curText)) };
    }
  }
  return json({ doc, total: keys.length, offset, items, ...(current ? { current, unrecorded, undo } : {}) });
}
