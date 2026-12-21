// Photos and documents attached to an apartment lead (pure rules, shared by the Worker and the page).
//
// R2 layout (private, under invest/ so Files, share links and the JSON export never see them):
//   invest/leads/<leadId>/<fileId>        the file, customMetadata { name, type }
//   invest/leads/<leadId>/<fileId>.thumb  optional small WebP/JPEG preview made by the browser
//
// The content type is decided from the file's first bytes, not from what the browser claims.

export const LEAD_FILES_PREFIX = 'invest/leads/';
export const MAX_LEAD_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_THUMB_BYTES = 300 * 1024;
export const MAX_FILES_PER_LEAD = 60;

export type LeadFileType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf';
export const LEAD_FILE_TYPES: readonly LeadFileType[] = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
/** Types a browser can show in an <img> */
export const PREVIEWABLE: readonly LeadFileType[] = ['image/jpeg', 'image/png', 'image/webp'];

export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const FILE_ID = /^f[a-z0-9]{6,40}$/;

export interface LeadFile {
  id: string;
  name: string;
  type: LeadFileType;
  size: number;
  uploaded: string;
  thumb: boolean;
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** File type from the first bytes (at least 16). null = not allowed. */
export function sniffType(head: Uint8Array): LeadFileType | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(head, 0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(head, 4, 8) === 'ftyp' && ['heic', 'heix', 'heim', 'heis', 'mif1', 'msf1', 'hevc'].includes(ascii(head, 8, 12))) return 'image/heic';
  return null;
}

/** Display name: no path, no control characters, at most 120 characters (extension kept). */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  let s = base.replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '_').replace(/\s+/g, ' ').trim();
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 10 ? s.slice(dot) : '';
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s || 'fisier';
}

export const newFileId = (now = Date.now(), rnd = Math.random) =>
  `f${now.toString(36)}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, '0')}`;

export const leadPrefix = (leadId: string) => `${LEAD_FILES_PREFIX}${leadId}/`;
export const fileKey = (leadId: string, fileId: string) => `${leadPrefix(leadId)}${fileId}`;
export const thumbKey = (leadId: string, fileId: string) => `${fileKey(leadId, fileId)}.thumb`;

/** Builds the file list from an R2 listing of leadPrefix(leadId). Unknown keys are ignored. Newest first. */
export function filesFromListing(
  leadId: string,
  objects: readonly { key: string; size: number; uploaded: Date | string; customMetadata?: Record<string, string> }[],
): LeadFile[] {
  const prefix = leadPrefix(leadId);
  const thumbs = new Set(objects.filter(o => o.key.endsWith('.thumb')).map(o => o.key.slice(prefix.length, -6)));
  const out: LeadFile[] = [];
  for (const o of objects) {
    const id = o.key.slice(prefix.length);
    if (!o.key.startsWith(prefix) || !FILE_ID.test(id)) continue;
    const type = o.customMetadata?.type as LeadFileType | undefined;
    if (!type || !LEAD_FILE_TYPES.includes(type)) continue;
    out.push({
      id, name: o.customMetadata?.name || id, type,
      size: o.size, uploaded: typeof o.uploaded === 'string' ? o.uploaded : o.uploaded.toISOString(), thumb: thumbs.has(id),
    });
  }
  return out.sort((a, b) => b.uploaded.localeCompare(a.uploaded) || b.id.localeCompare(a.id));
}

export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
