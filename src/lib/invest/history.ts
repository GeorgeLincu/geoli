// Change history (wave 3, item 9): what changed between two versions of an investment document
// (data.json, tax-rules.json, ips.json), by entity type and id, in plain Romanian.
// Pure logic, used by worker/backup.ts (GET /vault/api/invest/backup/history) and tested in history.test.ts.
//
// Lists of entities (transactions, accounts, goals…) are matched by id, so reordering is not a change.
// Everything else (settings, calendar options…) is compared field by field and grouped by its top-level key.
import type { DocName } from './types';

export interface FieldChange { field: string; before: string; after: string }

export interface ItemChange {
  kind: 'added' | 'removed' | 'changed';
  id: string;
  name: string;
  /** For 'changed': field old → new (capped at MAX_FIELDS) */
  fields?: FieldChange[];
  moreFields?: number;
}

export interface GroupChange {
  key: string;
  label: string;
  added: number;
  removed: number;
  changed: number;
  /** Collections: the entities; objects (settings…): one 'changed' item whose fields are the changed values */
  items: ItemChange[];
  /** Items left out of `items` (cap MAX_ITEMS) */
  more: number;
}

export interface DocDiff {
  groups: GroupChange[];
  /** One line, e.g. "+3 tranzacții, 1 tranzacție modificată (VWCE 12.03), setări plan schimbate" */
  summary: string;
  empty: boolean;
}

export const MAX_ITEMS = 100;
export const MAX_FIELDS = 30;
const MAX_VALUE = 80;
const NAMES_IN_SUMMARY = 2;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Romanian noun forms; gender decides the participle ending (modificat/modificată/modificate/modificați). */
interface Noun { one: string; many: string; g: 'm' | 'f' | 'n' }

interface Ctx { instruments: Map<string, string>; accounts: Map<string, string> }

interface Collection {
  /** Path from the document root, e.g. "calendar.planned" */
  path: string;
  noun: Noun;
  key: (item: Obj, index: number) => string;
  name: (item: Obj, ctx: Ctx) => string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const dm = (iso: unknown) => { const s = str(iso); const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${m[3]}.${m[2]}` : s; };
const dmy = (iso: unknown) => { const s = str(iso); const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${m[3]}.${m[2]}.${m[1]}` : s; };
const byId = (it: Obj, i: number) => str(it.id) || `#${i}`;
const field = (f: string) => (it: Obj) => str(it[f]) || str(it.id) || '?';
const instr = (id: unknown, ctx: Ctx) => ctx.instruments.get(str(id)) ?? str(id);
const acct = (id: unknown, ctx: Ctx) => ctx.accounts.get(str(id)) ?? str(id);

const N = (one: string, many: string, g: Noun['g']): Noun => ({ one, many, g });

const DATA_COLLECTIONS: Collection[] = [
  { path: 'transactions', noun: N('tranzacție', 'tranzacții', 'f'), key: byId,
    name: (t, c) => `${t.instrumentId ? instr(t.instrumentId, c) : acct(t.accountId, c)} ${dm(t.date)}`.trim() },
  { path: 'accounts', noun: N('cont', 'conturi', 'n'), key: byId, name: field('name') },
  { path: 'instruments', noun: N('instrument', 'instrumente', 'n'), key: byId, name: it => str(it.ticker) || str(it.name) || str(it.id) },
  { path: 'targets', noun: N('țintă de alocare', 'ținte de alocare', 'f'), key: byId, name: field('label') },
  { path: 'scenarios', noun: N('scenariu', 'scenarii', 'n'), key: byId, name: field('name') },
  { path: 'prices', noun: N('preț manual', 'prețuri manuale', 'n'), key: (p, i) => (str(p.instrumentId) && str(p.date) ? `${str(p.instrumentId)}|${str(p.date)}` : `#${i}`),
    name: (p, c) => `${instr(p.instrumentId, c)} ${dmy(p.date)}` },
  { path: 'fxRates', noun: N('curs manual', 'cursuri manuale', 'n'), key: (r, i) => (str(r.currency) && str(r.date) ? `${str(r.currency)}|${str(r.date)}` : `#${i}`),
    name: r => `${str(r.currency)} ${dmy(r.date)}` },
  { path: 'pensionValues', noun: N('valoare pensie', 'valori pensie', 'f'), key: byId, name: (p, c) => `${acct(p.accountId, c)} ${dmy(p.date)}` },
  { path: 'importPresets', noun: N('șablon de import', 'șabloane de import', 'n'), key: byId, name: field('name') },
  { path: 'calendar.dividends', noun: N('program de dividende', 'programe de dividende', 'n'), key: byId, name: (d, c) => instr(d.instrumentId, c) },
  { path: 'calendar.planned', noun: N('încasare planificată', 'încasări planificate', 'f'), key: byId, name: p => `${str(p.label)} ${dmy(p.date)}`.trim() },
  { path: 'calendar.bonds', noun: N('frecvență cupon', 'frecvențe cupon', 'f'), key: (b, i) => str(b.instrumentId) || `#${i}`, name: (b, c) => instr(b.instrumentId, c) },
  { path: 'calendar.reinvest', noun: N('marcaj de reinvestire', 'marcaje de reinvestire', 'n'), key: (r, i) => (str(r.instrumentId) ? `${str(r.instrumentId)}|${str(r.maturity)}` : `#${i}`),
    name: (r, c) => `${instr(r.instrumentId, c)} ${dmy(r.maturity)}`.trim() },
  { path: 'netWorth.assets', noun: N('bun (avere)', 'bunuri (avere)', 'n'), key: byId, name: field('name') },
  { path: 'netWorth.liabilities', noun: N('datorie', 'datorii', 'f'), key: byId, name: field('name') },
  { path: 'journal', noun: N('notă în jurnal', 'note în jurnal', 'f'), key: byId, name: j => `${str(j.title)} ${dmy(j.date)}`.trim() },
  { path: 'realEstate.scenarios', noun: N('scenariu imobiliar', 'scenarii imobiliare', 'n'), key: byId, name: field('name') },
  { path: 'propertyLeads', noun: N('lead imobiliar', 'lead-uri imobiliare', 'n'), key: byId, name: field('title') },
  { path: 'newBuilds.projects', noun: N('proiect bloc nou', 'proiecte bloc nou', 'n'), key: byId, name: field('name') },
  { path: 'newBuilds.customQuestions', noun: N('întrebare proprie', 'întrebări proprii', 'f'), key: byId, name: field('title') },
  { path: 'goals', noun: N('obiectiv', 'obiective', 'n'), key: byId, name: field('name') },
];

const TAX_COLLECTIONS: Collection[] = [
  { path: 'years', noun: N('an fiscal', 'ani fiscali', 'm'), key: (y, i) => str(y.year) || `#${i}`, name: y => `anul ${str(y.year)}` },
];

const IPS_COLLECTIONS: Collection[] = [
  { path: 'versions', noun: N('versiune IPS', 'versiuni IPS', 'f'), key: (v, i) => str(v.date) || `#${i}`, name: v => `din ${dmy(v.date)}` },
];

const COLLECTIONS: Record<DocName, Collection[]> = { data: DATA_COLLECTIONS, 'tax-rules': TAX_COLLECTIONS, ips: IPS_COLLECTIONS };

/** Objects compared field by field: label + summary phrase. Unknown keys fall back to "<key> schimbat". */
const OBJECT_GROUPS: Record<string, { label: string; phrase: string }> = {
  settings: { label: 'Setări plan', phrase: 'setări plan schimbate' },
  calendar: { label: 'Calendar venituri', phrase: 'calendar schimbat' },
  netWorth: { label: 'Avere netă', phrase: 'avere netă schimbată' },
  realEstate: { label: 'Imobiliare', phrase: 'imobiliare schimbate' },
  newBuilds: { label: 'Bloc nou', phrase: 'bloc nou schimbat' },
  planning: { label: 'Planificare fiscală', phrase: 'planificare fiscală schimbată' },
  draft: { label: 'Ciornă IPS', phrase: 'ciornă IPS schimbată' },
};
/** Bookkeeping fields that are not a change George made */
const IGNORED_TOP = new Set(['version']);

/** Romanian labels for common field names (the rest are shown as they are stored). */
const FIELD_LABEL: Record<string, string> = {
  name: 'nume', date: 'data', type: 'tip', accountId: 'cont', toAccountId: 'în contul', instrumentId: 'instrument',
  quantity: 'cantitate', price: 'preț', amount: 'sumă', currency: 'monedă', fees: 'comisioane', withheldTax: 'impozit reținut',
  note: 'notă', notes: 'note', title: 'titlu', label: 'etichetă', weight: 'pondere', band: 'bandă', value: 'valoare',
  status: 'stare', ticker: 'ticker', isin: 'ISIN', assetClass: 'clasă', region: 'regiune', institution: 'instituție',
  closed: 'închis', target: 'țintă', targetDate: 'data țintă', priority: 'prioritate', text: 'text',
  monthlyContribution: 'contribuție lunară', retirementSpending: 'cheltuieli la pensie', inflation: 'inflație', swr: 'rată de retragere',
  yearsToInvest: 'ani de investit', birthYear: 'anul nașterii', manualCapital: 'capital manual', contributionGrowth: 'creștere contribuție',
  confirmed: 'confirmat', changeNote: 'notă schimbare', monthlyExpenses: 'cheltuieli lunare',
};

function fieldLabel(path: string): string {
  return path.split('.').map(p => {
    const m = /^([^[]*)(\[\d+\])?$/.exec(p);
    return m ? `${FIELD_LABEL[m[1]] ?? m[1]}${m[2] ?? ''}` : p;
  }).join(' › ');
}

function fmtValue(key: string, v: unknown, ctx: Ctx): string {
  if (v === undefined || v === null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'da' : 'nu';
  const last = key.split('.').pop()!.replace(/\[\d+\]$/, '');
  if (typeof v === 'string' && (last === 'instrumentId' || last === 'referenceInstrumentId')) return instr(v, ctx);
  if (typeof v === 'string' && (last === 'accountId' || last === 'toAccountId')) return acct(v, ctx);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return dmy(v);
  const s = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : JSON.stringify(v);
  const one = s.replace(/\s+/g, ' ');
  return one.length > MAX_VALUE ? `${one.slice(0, MAX_VALUE - 1)}…` : one;
}

/** Leaves of a value as "a.b[0].c" → value; empty arrays/objects are leaves themselves. */
function flatten(v: unknown, prefix: string, out: Map<string, unknown>, skip?: Set<string>) {
  if (Array.isArray(v)) {
    if (!v.length) { out.set(prefix, '[]'); return; }
    if (v.every(x => typeof x !== 'object' || x === null)) { out.set(prefix, v.map(x => String(x)).join(', ')); return; }
    v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out));
    return;
  }
  if (isObj(v)) {
    if (!Object.keys(v).length && prefix) { out.set(prefix, '{}'); return; }
    const keys = Object.keys(v).filter(k => !skip?.has(prefix ? `${prefix}.${k}` : k));
    for (const k of keys) flatten(v[k], prefix ? `${prefix}.${k}` : k, out, skip);
    return;
  }
  out.set(prefix, v);
}

function fieldChanges(before: unknown, after: unknown, ctx: Ctx, prefix = '', skip?: Set<string>): FieldChange[] {
  const a = new Map<string, unknown>(), b = new Map<string, unknown>();
  flatten(before, prefix, a, skip);
  flatten(after, prefix, b, skip);
  const out: FieldChange[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k);
    if (x === y || JSON.stringify(x) === JSON.stringify(y)) continue;
    out.push({ field: fieldLabel(k), before: fmtValue(k, x, ctx), after: fmtValue(k, y, ctx) });
  }
  return out;
}

function at(doc: unknown, path: string): unknown {
  let cur: unknown = doc;
  for (const p of path.split('.')) { if (!isObj(cur)) return undefined; cur = cur[p]; }
  return cur;
}

function names(doc: unknown, path: string, nameOf: (it: Obj) => string, into: Map<string, string>) {
  const list = at(doc, path);
  if (!Array.isArray(list)) return;
  for (const it of list) if (isObj(it) && typeof it.id === 'string') into.set(it.id, nameOf(it));
}

function context(before: unknown, after: unknown): Ctx {
  const ctx: Ctx = { instruments: new Map(), accounts: new Map() };
  for (const d of [before, after]) {
    names(d, 'instruments', it => str(it.ticker) || str(it.name) || str(it.id), ctx.instruments);
    names(d, 'accounts', it => str(it.name) || str(it.id), ctx.accounts);
  }
  return ctx;
}

function diffCollection(c: Collection, before: unknown, after: unknown, ctx: Ctx): GroupChange | null {
  const toMap = (v: unknown) => {
    const m = new Map<string, Obj>();
    if (Array.isArray(v)) v.forEach((it, i) => { if (isObj(it)) m.set(c.key(it, i), it); });
    return m;
  };
  const a = toMap(before), b = toMap(after);
  const items: ItemChange[] = [];
  let added = 0, removed = 0, changed = 0;
  for (const [id, it] of b) {
    const old = a.get(id);
    if (!old) { added++; items.push({ kind: 'added', id, name: c.name(it, ctx) }); continue; }
    if (JSON.stringify(old) === JSON.stringify(it)) continue;
    const fields = fieldChanges(old, it, ctx);
    if (!fields.length) continue; // only the key order differs
    changed++;
    items.push({ kind: 'changed', id, name: c.name(it, ctx), fields: fields.slice(0, MAX_FIELDS), ...(fields.length > MAX_FIELDS ? { moreFields: fields.length - MAX_FIELDS } : {}) });
  }
  for (const [id, it] of a) if (!b.has(id)) { removed++; items.push({ kind: 'removed', id, name: c.name(it, ctx) }); }
  if (!items.length) return null;
  return { key: c.path, label: c.noun.many[0].toUpperCase() + c.noun.many.slice(1), added, removed, changed, items: items.slice(0, MAX_ITEMS), more: Math.max(0, items.length - MAX_ITEMS) };
}

const changedWord = (n: number, g: Noun['g']) =>
  n === 1 ? (g === 'f' ? 'modificată' : 'modificat') : (g === 'm' ? 'modificați' : 'modificate');
const removedWord = (n: number, g: Noun['g']) =>
  n === 1 ? (g === 'f' ? 'ștearsă' : 'șters') : (g === 'm' ? 'șterși' : 'șterse');

function listNames(items: ItemChange[], kind: ItemChange['kind'], n: number) {
  if (n > NAMES_IN_SUMMARY) return '';
  const ns = items.filter(i => i.kind === kind).map(i => i.name).filter(Boolean);
  return ns.length ? ` (${ns.join(', ')})` : '';
}

function collectionPhrases(g: GroupChange, noun: Noun): string[] {
  const out: string[] = [];
  const word = (n: number) => (n === 1 ? noun.one : noun.many);
  if (g.added) out.push(`+${g.added} ${word(g.added)}${listNames(g.items, 'added', g.added)}`);
  if (g.changed) out.push(`${g.changed} ${word(g.changed)} ${changedWord(g.changed, noun.g)}${listNames(g.items, 'changed', g.changed)}`);
  if (g.removed) out.push(`${g.removed} ${word(g.removed)} ${removedWord(g.removed, noun.g)}${listNames(g.items, 'removed', g.removed)}`);
  return out;
}

/**
 * What changed from `before` to `after` (both parsed documents of the same kind). `before` null = the oldest kept copy,
 * there is nothing to compare with (the result is empty and its summary says so).
 */
export function diffDocs(doc: DocName, before: unknown, after: unknown): DocDiff {
  if (before === null || before === undefined) return { groups: [], summary: 'cea mai veche copie păstrată (nu are cu ce fi comparată)', empty: true };
  const ctx = context(before, after);
  const cols = COLLECTIONS[doc];
  const groups: GroupChange[] = [];
  const phrases: string[] = [];

  for (const c of cols) {
    const g = diffCollection(c, at(before, c.path), at(after, c.path), ctx);
    if (g) { groups.push(g); phrases.push(...collectionPhrases(g, c.noun)); }
  }

  // Everything outside the collections, by top-level key
  const colPaths = new Set(cols.map(c => c.path));
  const a = isObj(before) ? before : {}, b = isObj(after) ? after : {};
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (IGNORED_TOP.has(key) || colPaths.has(key)) continue;
    // Skip nested collections already compared above (e.g. calendar.planned inside calendar)
    const skip = new Set([...colPaths].filter(p => p.startsWith(`${key}.`)));
    const fields = fieldChanges(a[key], b[key], ctx, key, skip).map(f => ({ ...f, field: f.field.replace(/^[^›]*›\s*/, '') || f.field }));
    if (!fields.length) continue;
    const meta = OBJECT_GROUPS[key] ?? { label: key, phrase: `${key} schimbat` };
    groups.push({ key, label: meta.label, added: 0, removed: 0, changed: 1, items: [{ kind: 'changed', id: key, name: meta.label, fields: fields.slice(0, MAX_FIELDS), ...(fields.length > MAX_FIELDS ? { moreFields: fields.length - MAX_FIELDS } : {}) }], more: 0 });
    phrases.push(meta.phrase);
  }

  return { groups, summary: phrases.length ? phrases.join(', ') : 'fără modificări de conținut', empty: !phrases.length };
}
