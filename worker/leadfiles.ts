// Photos and documents per apartment lead (/vault/invest/lead-uri/), owner only (routed from invest.ts).
//
//   GET    /vault/api/invest/leads/summary                         → { files, bytes } over every lead
//   GET    /vault/api/invest/leads/<leadId>/files                  → { files: LeadFile[] }
//   POST   /vault/api/invest/leads/<leadId>/files                  → upload; body = the file, X-File-Name = encodeURIComponent(name)
//   DELETE /vault/api/invest/leads/<leadId>/files                  → delete every file of the lead (after the lead is deleted)
//   GET    /vault/api/invest/leads/<leadId>/files/<fileId>         → the file (inline; ?thumb=1 → preview if any; ?download=1)
//   PUT    /vault/api/invest/leads/<leadId>/files/<fileId>/thumb   → small preview made by the browser (JPEG/PNG/WebP)
//   DELETE /vault/api/invest/leads/<leadId>/files/<fileId>         → delete one file (and its preview)
//
// Stored under invest/leads/ (see src/lib/invest/lead-files.ts), so Files, share links and the JSON export never list them.
// The type comes from the file's first bytes; anything else than JPEG/PNG/WebP/HEIC/PDF is refused.
import type { Env } from './index';
import { baseHeaders, error, json } from './http';
import { INVEST_PREFIX, getJson, listKeys } from './store';
import type { InvestData } from '../src/lib/invest/types';
import {
  LEAD_FILES_PREFIX, MAX_LEAD_FILE_BYTES, MAX_THUMB_BYTES, MAX_FILES_PER_LEAD, PREVIEWABLE, SAFE_ID, FILE_ID,
  sniffType, cleanFileName, newFileId, leadPrefix, fileKey, thumbKey, filesFromListing, type LeadFileType,
} from '../src/lib/invest/lead-files';

const DATA_KEY = `${INVEST_PREFIX}data.json`;

async function listLead(env: Env, leadId: string) {
  const objects: { key: string; size: number; uploaded: Date; customMetadata?: Record<string, string> }[] = [];
  let cursor: string | undefined;
  do {
    // `include` is needed for customMetadata in list results
    const page = await env.VAULT.list({ prefix: leadPrefix(leadId), cursor, include: ['customMetadata'] } as R2ListOptions);
    for (const o of page.objects) objects.push({ key: o.key, size: o.size, uploaded: o.uploaded, customMetadata: o.customMetadata });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

/** Reads the whole body up to `max` bytes; a Response on error. */
async function readBody(request: Request, max: number): Promise<Uint8Array | Response> {
  const length = Number(request.headers.get('Content-Length') || NaN);
  if (Number.isFinite(length) && length > max) return error(413, `Fișierul e prea mare (max ${Math.round(max / 1024 / 1024 * 10) / 10} MB).`);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength > max) return error(413, 'Fișierul e prea mare.');
  if (buf.byteLength < 16) return error(400, 'Fișierul e gol.');
  return buf;
}

function disposition(kind: 'inline' | 'attachment', name: string) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function serve(env: Env, key: string, name: string, type: LeadFileType, download: boolean) {
  const obj = await env.VAULT.get(key);
  if (!obj) return error(404, 'Not found');
  const headers = new Headers(baseHeaders);
  headers.set('Content-Type', type);
  headers.set('Content-Length', String(obj.size));
  headers.set('Content-Disposition', disposition(download ? 'attachment' : 'inline', name));
  // Same rule as the vault files: sandbox everything except PDFs (Chrome's PDF viewer refuses to run sandboxed)
  if (type !== 'application/pdf') headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  return new Response(obj.body, { headers });
}

export async function handleLeadFilesApi(request: Request, env: Env, sub: string, url: URL): Promise<Response> {
  const method = request.method;

  if (sub === 'summary' && method === 'GET') {
    const all = await listKeys(env, LEAD_FILES_PREFIX);
    const files = all.filter(o => !o.key.endsWith('.thumb'));
    return json({ files: files.length, bytes: all.reduce((a, o) => a + o.size, 0), leads: new Set(files.map(o => o.key.split('/')[2])).size });
  }

  const m = /^([^/]+)\/files(?:\/([^/]+)(\/thumb)?)?$/.exec(sub);
  if (!m || !SAFE_ID.test(m[1]) || (m[2] !== undefined && !FILE_ID.test(m[2]))) return error(404, 'Not found');
  const [, leadId, fileId, thumb] = m;

  // ── The lead's list ──
  if (!fileId) {
    if (method === 'GET') return json({ files: filesFromListing(leadId, await listLead(env, leadId)) });

    if (method === 'POST') {
      const data = await getJson<InvestData>(env, DATA_KEY);
      if (!data?.propertyLeads?.some(l => l.id === leadId)) return error(404, 'Lead-ul nu există (salvează-l întâi).');
      const existing = filesFromListing(leadId, await listLead(env, leadId));
      if (existing.length >= MAX_FILES_PER_LEAD) return error(409, `Maximum ${MAX_FILES_PER_LEAD} fișiere pe lead.`);
      const body = await readBody(request, MAX_LEAD_FILE_BYTES);
      if (body instanceof Response) return body;
      const type = sniffType(body.subarray(0, 32));
      if (!type) return error(415, 'Doar poze JPEG, PNG, WebP, HEIC sau documente PDF.');
      let raw = request.headers.get('X-File-Name') || '';
      try { raw = decodeURIComponent(raw); } catch { /* keep as sent */ }
      const name = cleanFileName(raw);
      const id = newFileId();
      const put = await env.VAULT.put(fileKey(leadId, id), body, {
        httpMetadata: { contentType: type }, customMetadata: { name, type },
      });
      return json({ ok: true, file: { id, name, type, size: body.byteLength, uploaded: put.uploaded.toISOString(), thumb: false } }, 201);
    }

    if (method === 'DELETE') {
      const keys = (await listLead(env, leadId)).map(o => o.key);
      for (let i = 0; i < keys.length; i += 1000) await env.VAULT.delete(keys.slice(i, i + 1000));
      return json({ ok: true, deleted: keys.filter(k => !k.endsWith('.thumb')).length });
    }
    return error(405, 'Method not allowed');
  }

  // ── One file ──
  const head = await env.VAULT.head(fileKey(leadId, fileId));
  if (!head) return error(404, 'Not found');
  const name = head.customMetadata?.name || fileId;
  const type = head.customMetadata?.type as LeadFileType;

  if (thumb) {
    if (method !== 'PUT') return error(405, 'Method not allowed');
    if (!PREVIEWABLE.includes(type) && type !== 'image/heic') return error(409, 'Previzualizare doar pentru poze.');
    const body = await readBody(request, MAX_THUMB_BYTES);
    if (body instanceof Response) return body;
    const t = sniffType(body.subarray(0, 32));
    if (!t || !PREVIEWABLE.includes(t)) return error(415, 'Previzualizarea trebuie să fie JPEG, PNG sau WebP.');
    await env.VAULT.put(thumbKey(leadId, fileId), body, { httpMetadata: { contentType: t }, customMetadata: { type: t } });
    return json({ ok: true });
  }

  if (method === 'GET' || method === 'HEAD') {
    if (url.searchParams.get('thumb') === '1') {
      const th = await env.VAULT.head(thumbKey(leadId, fileId));
      const tt = th?.customMetadata?.type as LeadFileType | undefined;
      if (th && tt && PREVIEWABLE.includes(tt)) return serve(env, thumbKey(leadId, fileId), name, tt, false);
    }
    return serve(env, fileKey(leadId, fileId), name, type, url.searchParams.get('download') === '1');
  }
  if (method === 'DELETE') {
    await env.VAULT.delete([fileKey(leadId, fileId), thumbKey(leadId, fileId)]);
    return json({ ok: true });
  }
  return error(405, 'Method not allowed');
}
