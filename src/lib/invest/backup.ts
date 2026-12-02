// Full export / restore of the private investment data (Phase 8). Pure logic, used by worker/backup.ts and tested.
//
// An export is one JSON file:
//   { format: "geoli-invest-export", version: 1, exportedAt, groups: [...], files: { "<path under invest/>": <JSON> } }
// Groups:
//   docs    — always: data.json (incl. real estate, journal, calendar…), tax-rules.json, ips.json, alerts.json and
//             monthly.json (e-mail settings), snapshots/<year>-12-31.json
//   market  — optional: fx/<year>.json, prices/<year>.json (also hold George's manual prices), history/*.json
//   state   — optional: market-status.json, alerts-state.json, monthly-state.json (what was already sent, last runs)
//   backups — optional, export only: everything under backups/ (never written back by a restore)
// A restore writes only the files in the export (others stay as they are), after saving the current versions of those
// files as a restore point in backups/restore/<time>.json (itself an export, so it can be restored the same way).
import { DOC_NAMES, type DocName, type InvestData, type IpsDoc, type TaxRules, type YearSnapshot } from './types';
import { validateDoc, validateSnapshot, MAX_DOC_BYTES, MAX_SNAPSHOT_BYTES } from './validate';
import { validateAlertSettings } from './alerts';
import { validateMonthlySettings } from './monthly';

export const EXPORT_FORMAT = 'geoli-invest-export';
export const EXPORT_VERSION = 1;
export const EXPORT_GROUPS = ['docs', 'market', 'state', 'backups'] as const;
export type ExportGroup = (typeof EXPORT_GROUPS)[number];
/** Upload limit for a restore (the Worker reads the whole body) */
export const MAX_IMPORT_BYTES = 30 * 1024 * 1024;
/** Download limit for an export */
export const MAX_EXPORT_BYTES = 60 * 1024 * 1024;
export const RESTORE_POINTS_KEPT = 10;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  groups: ExportGroup[];
  /** Path under invest/ → parsed JSON */
  files: Record<string, unknown>;
}

const YEAR = '(\\d{4})';
const SAFE_ID = '[A-Za-z0-9_-]{1,64}';
const STAMP = '[0-9TZ-]{10,40}';

interface Kind { group: ExportGroup; kind: string; label: string; restorable: boolean }

/** What a path under invest/ is; null = not part of the investment data (rejected on restore). */
export function classifyPath(path: string): Kind | null {
  let m: RegExpExecArray | null;
  if (/^(data|tax-rules|ips)\.json$/.test(path)) {
    const name = path.slice(0, -5) as DocName;
    return { group: 'docs', kind: `doc:${name}`, label: DOC_LABEL[name], restorable: true };
  }
  if (path === 'alerts.json') return { group: 'docs', kind: 'alerts', label: 'Setări alerte e-mail', restorable: true };
  if (path === 'monthly.json') return { group: 'docs', kind: 'monthly', label: 'Setări rezumat lunar pe e-mail', restorable: true };
  if ((m = new RegExp(`^snapshots/${YEAR}-12-31\\.json$`).exec(path))) return { group: 'docs', kind: 'snapshot', label: `Instantaneu 31.12.${m[1]}`, restorable: true };
  if ((m = new RegExp(`^fx/${YEAR}\\.json$`).exec(path))) return { group: 'market', kind: 'fx', label: `Cursuri BNR ${m[1]}`, restorable: true };
  if ((m = new RegExp(`^prices/${YEAR}\\.json$`).exec(path))) return { group: 'market', kind: 'prices', label: `Prețuri ${m[1]}`, restorable: true };
  if (path === 'history/index.json') return { group: 'market', kind: 'history-index', label: 'Istoric lung — index', restorable: true };
  if ((m = new RegExp(`^history/(${SAFE_ID})\\.json$`).exec(path))) return { group: 'market', kind: 'history', label: `Istoric lung — ${m[1]}`, restorable: true };
  if (path === 'market-status.json') return { group: 'state', kind: 'state', label: 'Starea actualizării prețurilor', restorable: true };
  if (path === 'alerts-state.json') return { group: 'state', kind: 'state', label: 'Jurnalul alertelor trimise', restorable: true };
  if (path === 'monthly-state.json') return { group: 'state', kind: 'state', label: 'Jurnalul rezumatelor lunare', restorable: true };
  if (path.startsWith('backups/') && /^[A-Za-z0-9_./-]{1,200}$/.test(path) && !path.includes('..')) {
    return { group: 'backups', kind: 'backup', label: 'Copie de siguranță', restorable: false };
  }
  return null;
}

export const DOC_LABEL: Record<DocName, string> = { data: 'Date (conturi, instrumente, tranzacții…)', 'tax-rules': 'Reguli fiscale', ips: 'IPS' };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkYearDoc(v: unknown, year: number, inner: 'rates' | 'prices'): string[] {
  if (!isObj(v)) return ['object expected'];
  const p: string[] = [];
  if (v.year !== year) p.push('year does not match the file name');
  const body = v[inner];
  if (!isObj(body)) return [...p, `${inner}: object expected`];
  if (inner === 'rates') {
    for (const [d, r] of Object.entries(body)) {
      if (!DATE.test(d) || !isObj(r) || !Object.values(r).every(x => typeof x === 'number' && Number.isFinite(x))) { p.push(`rates.${d}: invalid`); break; }
    }
  } else {
    for (const [id, days] of Object.entries(body)) {
      if (!new RegExp(`^${SAFE_ID}$`).test(id) || !isObj(days)) { p.push(`prices.${id}: invalid`); break; }
      const bad = Object.entries(days).find(([d, pt]) => !DATE.test(d) || !isObj(pt) || typeof pt.close !== 'number' || !Number.isFinite(pt.close));
      if (bad) { p.push(`prices.${id}.${bad[0]}: invalid`); break; }
    }
  }
  return p;
}

/** Problems of one file from an export (empty = it may be written). `size` = its JSON length. */
export function validateEntry(path: string, value: unknown, size: number): string[] {
  const k = classifyPath(path);
  if (!k) return ['fișier necunoscut'];
  if (!k.restorable) return [];
  if (size > MAX_DOC_BYTES) return ['prea mare'];
  switch (k.kind) {
    case 'doc:data': case 'doc:tax-rules': case 'doc:ips':
      return validateDoc(k.kind.slice(4) as DocName, value);
    case 'alerts': {
      if (size > 20_000) return ['prea mare'];
      return validateAlertSettings(value).problems;
    }
    case 'monthly': {
      if (size > 20_000) return ['prea mare'];
      return validateMonthlySettings(value).problems;
    }
    case 'snapshot': {
      if (size > MAX_SNAPSHOT_BYTES) return ['prea mare'];
      return validateSnapshot(Number(path.slice(10, 14)), value);
    }
    case 'fx': return checkYearDoc(value, Number(path.slice(3, 7)), 'rates');
    case 'prices': return checkYearDoc(value, Number(path.slice(7, 11)), 'prices');
    case 'history-index': return isObj(value) && isObj(value.instruments) ? [] : ['instruments: object expected'];
    case 'history': return isObj(value) && Array.isArray(value.weekly) ? [] : ['weekly: list expected'];
    default: return isObj(value) ? [] : ['object expected'];
  }
}

export interface ParsedExport { file: ExportFile | null; problems: string[] }

/** Checks the envelope of an uploaded export (not the files inside, see validateEntry). */
export function parseExport(v: unknown): ParsedExport {
  if (!isObj(v)) return { file: null, problems: ['Fișierul nu este un export JSON.'] };
  if (v.format !== EXPORT_FORMAT) return { file: null, problems: ['Fișierul nu este un export din secțiunea Investiții.'] };
  if (v.version !== EXPORT_VERSION) return { file: null, problems: [`Versiune de export necunoscută (${String(v.version)}).`] };
  if (!isObj(v.files)) return { file: null, problems: ['Exportul nu conține fișiere.'] };
  if (Object.keys(v.files).length > 5000) return { file: null, problems: ['Prea multe fișiere în export.'] };
  const groups = Array.isArray(v.groups) ? v.groups.filter((g): g is ExportGroup => (EXPORT_GROUPS as readonly unknown[]).includes(g)) : ['docs' as const];
  return {
    file: { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: typeof v.exportedAt === 'string' ? v.exportedAt.slice(0, 40) : '', groups, files: v.files },
    problems: [],
  };
}

/** Where a single backup file restores to: backups/<doc>/<t>.json → <doc>.json, backups/snapshots/<y>/<t>.json → snapshot. */
export function backupTarget(path: string): string | 'bundle' | null {
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^backups/(data|tax-rules|ips)/${STAMP}\\.json$`).exec(path))) return `${m[1]}.json`;
  if ((m = new RegExp(`^backups/snapshots/${YEAR}/${STAMP}\\.json$`).exec(path))) return `snapshots/${m[1]}-12-31.json`;
  if (new RegExp(`^backups/restore/${STAMP}\\.json$`).test(path)) return 'bundle';
  return null;
}

/** "2026-11-28T10-15-00-000Z" (backup file stamp) → ISO time, or null. */
export function stampToIso(stamp: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(stamp);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
}
export const isoToStamp = (iso: string) => iso.replace(/[:.]/g, '-');

// ─── Preview ───

export type EntryStatus = 'new' | 'changed' | 'same' | 'invalid' | 'skipped';

export interface PreviewEntry {
  path: string;
  label: string;
  group: ExportGroup | 'unknown';
  status: EntryStatus;
  /** Short description of the current file and of the one in the export */
  now?: string;
  next?: string;
  problems?: string[];
}

export interface RestorePlan {
  entries: PreviewEntry[];
  /** Paths that would be written (new or changed, valid) */
  writes: string[];
  /** Valid paths whose content is identical to the current one */
  unchanged: number;
  invalid: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One-line human description of a file's content (Romanian). */
export function describe(path: string, v: unknown): string {
  const k = classifyPath(path);
  if (!k || !isObj(v)) return '';
  switch (k.kind) {
    case 'doc:data': {
      const d = v as unknown as InvestData;
      const tx = Array.isArray(d.transactions) ? d.transactions : [];
      const last = tx.reduce((m, t) => (typeof t?.date === 'string' && t.date > m ? t.date : m), '');
      return `${plural(d.accounts?.length ?? 0, 'cont', 'conturi')}, ${plural(d.instruments?.length ?? 0, 'instrument', 'instrumente')}, ${plural(tx.length, 'tranzacție', 'tranzacții')}${last ? `, ultima pe ${last.split('-').reverse().join('.')}` : ''}`;
    }
    case 'doc:tax-rules': {
      const years = ((v as unknown as TaxRules).years ?? []).map(y => y.year).sort();
      return years.length ? `ani: ${years.join(', ')}` : 'fără ani';
    }
    case 'doc:ips': {
      const d = v as unknown as IpsDoc;
      const vs = (d.versions ?? []).map(x => x.date).sort();
      return `${plural(vs.length, 'versiune', 'versiuni')}${vs.length ? `, ultima din ${vs[vs.length - 1].split('-').reverse().join('.')}` : ''}${d.draft ? ', cu ciornă' : ''}`;
    }
    case 'snapshot': {
      const s = v as unknown as YearSnapshot;
      const val = s.portfolioEur ?? s.computed?.portfolioEur;
      return typeof val === 'number' ? `portofoliu ${Math.round(val).toLocaleString('ro-RO')} €${s.portfolioEur !== undefined ? ' (corectat)' : ''}` : '';
    }
    case 'prices': {
      const p = isObj(v.prices) ? v.prices : {};
      return `${plural(Object.keys(p).length, 'instrument', 'instrumente')}`;
    }
    case 'fx': return `${plural(isObj(v.rates) ? Object.keys(v.rates).length : 0, 'zi', 'zile')}`;
    default: return '';
  }
}

/**
 * Compares the files of an export with the current ones (`current`: path → stored text, or null when missing).
 * Backups in the export are listed as skipped; unknown or invalid files as invalid. Nothing is ever deleted.
 */
export function planRestore(files: Record<string, unknown>, current: Record<string, string | null>): RestorePlan {
  const entries: PreviewEntry[] = [];
  const writes: string[] = [];
  let unchanged = 0, invalid = 0, skippedBackups = 0;
  for (const path of Object.keys(files).sort()) {
    const value = files[path];
    const k = classifyPath(path);
    if (k && !k.restorable) { skippedBackups++; continue; }
    const text = JSON.stringify(value) ?? '';
    const problems = validateEntry(path, value, text.length);
    const base = { path, label: k?.label ?? path, group: k?.group ?? 'unknown' as const };
    if (problems.length) { invalid++; entries.push({ ...base, status: 'invalid', problems: problems.slice(0, 5) }); continue; }
    const cur = current[path] ?? null;
    let curValue: unknown = null;
    if (cur !== null) { try { curValue = JSON.parse(cur); } catch { curValue = null; } }
    const status: EntryStatus = cur === null ? 'new' : cur === text ? 'same' : 'changed';
    if (status === 'same') unchanged++; else writes.push(path);
    entries.push({ ...base, status, next: describe(path, value), ...(cur !== null ? { now: describe(path, curValue) } : {}) });
  }
  if (skippedBackups) {
    entries.push({ path: 'backups/', label: `${plural(skippedBackups, 'copie de siguranță', 'copii de siguranță')} din fișier`, group: 'backups', status: 'skipped' });
  }
  return { entries, writes, unchanged, invalid };
}

/** Builds an export envelope around already-serialised files (path → JSON text), without re-parsing them. */
export function exportText(files: [string, string][], groups: readonly ExportGroup[], exportedAt: string): string {
  const head = JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt, groups });
  const body = files.map(([p, text]) => `${JSON.stringify(p)}:${text}`).join(',\n');
  return `${head.slice(0, -1)},"files":{\n${body}\n}}`;
}

/** Order the restore writes so the main data goes first (a partial failure leaves the most important file done). */
export function restoreOrder(paths: readonly string[]): string[] {
  const rank = (p: string) => {
    const i = DOC_NAMES.findIndex(n => p === `${n}.json`);
    if (i >= 0) return i;
    return p === 'alerts.json' || p === 'monthly.json' ? 10 : p.startsWith('snapshots/') ? 20 : 30;
  };
  return [...paths].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
