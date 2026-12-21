// „+ Tranzacție”: a compact form reachable from every invest page (header button; floating „+” on phones).
// Loads data.json fresh, checks with the same rules as Portofoliu → Tranzacții (checkTransaction + validateDoc)
// and saves with the ETag (a change from another tab or device is never overwritten). Native modal <dialog>.
import { loadDoc, saveDoc, ApiError, type Loaded } from './api';
import { validateDoc } from '../../lib/invest/validate';
import { checkTransaction, parseDecimal } from '../../lib/invest/tx-check';
import { instrumentLabel, resolveInstrument } from '../../lib/invest/quick-add';
import { TX_TYPE_LABEL } from '../../lib/invest/labels';
import type { Currency, Instrument, Transaction, TxType } from '../../lib/invest/types';
import { todayIso } from './dom';

const LAST_KEY = 'geoli-invest-quick-add';
const TRADE: TxType[] = ['buy', 'sell'];
const NO_INSTRUMENT: TxType[] = ['deposit', 'withdrawal'];

let wired = false;
let loaded: Loaded<'data'> | null = null;
let savedSomething = false;
let returnFocus: HTMLElement | null = null;

const dialog = () => document.getElementById('quickAdd') as HTMLDialogElement;
const form = () => document.getElementById('qaForm') as HTMLFormElement;
const field = <T extends HTMLElement = HTMLInputElement>(name: string) => form().elements.namedItem(name) as unknown as T;

function setState(text: string, kind: 'ok' | 'err' | '' = '') {
  const p = document.getElementById('qaState')!;
  p.textContent = text;
  if (kind) p.dataset.kind = kind; else delete p.dataset.kind;
}

const fmt = (n: number, cur: string) =>
  `${new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n)} ${cur}`;

function instruments(): Instrument[] { return loaded?.doc.instruments ?? []; }

function currentInstrument(): Instrument | null {
  const m = resolveInstrument(field('instrument').value, instruments());
  return m.kind === 'one' ? m.instrument : null;
}

function updateFields() {
  const type = field<HTMLSelectElement>('type').value as TxType;
  const trade = TRADE.includes(type);
  for (const l of form().querySelectorAll<HTMLElement>('[data-qa="trade"]')) l.hidden = !trade;
  for (const l of form().querySelectorAll<HTMLElement>('[data-qa="amount"]')) l.hidden = trade;
  form().querySelector<HTMLElement>('[data-qa="instrument"]')!.hidden = NO_INSTRUMENT.includes(type);
  updateMatch();
  updateTotal();
}

function updateMatch() {
  const out = document.getElementById('qaMatch')!;
  const m = resolveInstrument(field('instrument').value, instruments());
  out.className = 'inv-qa__match';
  if (m.kind === 'one') {
    out.textContent = `✓ ${instrumentLabel(m.instrument)} (${m.instrument.currency})`;
    out.classList.add('is-ok');
    field<HTMLSelectElement>('currency').value = m.instrument.currency;
  } else if (m.kind === 'many') {
    out.textContent = `${m.count} potriviri: ${m.first.map(i => i.ticker || i.name).join(', ')}${m.count > 3 ? '…' : ''}. Scrie mai mult.`;
  } else if (m.kind === 'none') {
    out.textContent = 'Niciun instrument cu acest nume. Instrumentele noi le adaugi în Portofoliu.';
    out.classList.add('is-bad');
  } else out.textContent = instruments().length ? '' : 'Nu ai instrumente încă (le adaugi în Portofoliu).';
  updateTotal();
}

function updateTotal() {
  const type = field<HTMLSelectElement>('type').value as TxType;
  const cur = field<HTMLSelectElement>('currency').value;
  const q = parseDecimal(field('quantity').value), p = parseDecimal(field('price').value);
  const fee = parseDecimal(field('fees').value) ?? 0;
  const out = document.getElementById('qaTotal')!;
  if (TRADE.includes(type) && q && p !== undefined && Number.isFinite(q * p) && Number.isFinite(fee)) {
    const gross = q * p;
    out.textContent = type === 'buy' ? `Total plătit: ${fmt(gross + fee, cur)}` : `Încasat net: ${fmt(gross - fee, cur)}`;
  } else out.textContent = '';
}

function fillAccounts() {
  const sel = field<HTMLSelectElement>('accountId');
  const accounts = (loaded?.doc.accounts ?? []).filter(a => !a.closed);
  const opts = accounts.map(a => { const o = document.createElement('option'); o.value = a.id; o.textContent = `${a.name} (${a.currency})`; return o; });
  if (!opts.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'Niciun cont: adaugă unul în Portofoliu'; opts.push(o); }
  sel.replaceChildren(...opts);
  const list = document.getElementById('qaInstList')!;
  list.replaceChildren(...instruments().map(i => { const o = document.createElement('option'); o.value = instrumentLabel(i); return o; }));
}

function remember() {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    const last = raw ? (JSON.parse(raw) as { accountId?: string; type?: string }) : {};
    if (last.accountId && [...field<HTMLSelectElement>('accountId').options].some(o => o.value === last.accountId)) field<HTMLSelectElement>('accountId').value = last.accountId;
    if (last.type && [...field<HTMLSelectElement>('type').options].some(o => o.value === last.type)) field<HTMLSelectElement>('type').value = last.type;
  } catch { /* ignore */ }
}

function syncAccountCurrency() {
  if (currentInstrument()) return;
  const a = loaded?.doc.accounts.find(x => x.id === field<HTMLSelectElement>('accountId').value);
  if (a) field<HTMLSelectElement>('currency').value = a.currency;
}

/** Reads the form; marks invalid numbers. Null when something is wrong (the message is shown). */
function readForm(): Transaction | null {
  const type = field<HTMLSelectElement>('type').value as TxType;
  const nums: Record<string, number | undefined> = {};
  let bad = false;
  for (const n of ['quantity', 'price', 'amount', 'fees']) {
    const f = field(n);
    const hidden = !!f.closest('label')?.hidden;
    const v = hidden ? undefined : parseDecimal(f.value);
    const invalid = v !== undefined && (Number.isNaN(v) || v < 0);
    f.setAttribute('aria-invalid', String(invalid));
    if (invalid) bad = true;
    nums[n] = v;
  }
  if (bad) { setState('Verifică numerele marcate cu roșu (fără semn minus).', 'err'); return null; }
  let instrumentId: string | undefined;
  const instField = field('instrument');
  if (!instField.closest('label')?.hidden && instField.value.trim()) {
    const i = currentInstrument();
    instField.setAttribute('aria-invalid', String(!i));
    if (!i) { setState('Alege instrumentul din listă (scrie tickerul sau numele până rămâne unul singur).', 'err'); instField.focus(); return null; }
    instrumentId = i.id;
  } else instField.setAttribute('aria-invalid', 'false');
  const t: Transaction = {
    id: crypto.randomUUID(),
    date: field('date').value,
    type,
    accountId: field<HTMLSelectElement>('accountId').value,
    currency: field<HTMLSelectElement>('currency').value as Currency,
  };
  if (instrumentId) t.instrumentId = instrumentId;
  if (TRADE.includes(type)) { t.quantity = nums.quantity; t.price = nums.price; } else t.amount = nums.amount;
  if (nums.fees) t.fees = nums.fees;
  for (const k of Object.keys(t) as (keyof Transaction)[]) if (t[k] === undefined) delete t[k];
  const problem = checkTransaction(t);
  if (problem) { setState(problem, 'err'); return null; }
  return t;
}

async function save(t: Transaction, retry = true): Promise<boolean> {
  loaded = await loadDoc('data'); // latest version and ETag, right before saving
  const next = structuredClone(loaded.doc);
  next.transactions.push(t);
  const problems = validateDoc('data', next);
  if (problems.length) { setState(`Date invalide: ${problems.slice(0, 2).join('; ')}`, 'err'); return false; }
  try {
    loaded = await saveDoc('data', loaded, next);
    return true;
  } catch (e) {
    // Saved elsewhere between our read and write: read again and add once more (nothing is overwritten)
    if (e instanceof ApiError && e.status === 412 && retry) return save(t, false);
    throw e;
  }
}

async function submit(ev: SubmitEvent) {
  ev.preventDefault();
  const t = readForm();
  if (!t) return;
  const btn = document.getElementById('qaSave') as HTMLButtonElement;
  btn.disabled = true;
  setState('Se salvează…');
  try {
    if (!(await save(t))) return;
    savedSomething = true;
    try { localStorage.setItem(LAST_KEY, JSON.stringify({ accountId: t.accountId, type: t.type })); } catch { /* ignore */ }
    const inst = t.instrumentId ? instruments().find(i => i.id === t.instrumentId) : null;
    setState(`Salvată: ${TX_TYPE_LABEL[t.type]}${inst ? ` · ${inst.ticker || inst.name}` : ''}${t.quantity ? ` · ${new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 6 }).format(t.quantity)} buc` : ''}. Poți adăuga încă una sau închide.`, 'ok');
    for (const n of ['instrument', 'quantity', 'price', 'amount', 'fees']) field(n).value = '';
    updateMatch();
    (TRADE.includes(t.type) ? field('instrument') : field('amount')).focus();
  } catch (e) {
    setState((e as Error).message, 'err');
  } finally {
    btn.disabled = false;
  }
}

function wire() {
  wired = true;
  const d = dialog();
  const f = form();
  f.addEventListener('submit', submit);
  field<HTMLSelectElement>('type').addEventListener('change', updateFields);
  field<HTMLSelectElement>('accountId').addEventListener('change', syncAccountCurrency);
  field('instrument').addEventListener('input', updateMatch);
  for (const n of ['quantity', 'price', 'fees']) field(n).addEventListener('input', updateTotal);
  field<HTMLSelectElement>('currency').addEventListener('change', updateTotal);
  for (const b of d.querySelectorAll('[data-close]')) b.addEventListener('click', () => d.close());
  d.addEventListener('close', () => {
    if (savedSomething) { savedSomething = false; location.reload(); return; }
    returnFocus?.focus();
    returnFocus = null;
  });
}

export async function openQuickAdd() {
  const d = dialog();
  if (!d || d.open) return;
  if (!wired) wire();
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const f = form();
  f.reset();
  field('date').value = todayIso();
  setState('Se încarcă conturile și instrumentele…');
  (document.getElementById('qaSave') as HTMLButtonElement).disabled = true;
  d.showModal();
  field('date').focus();
  try {
    loaded = await loadDoc('data');
    fillAccounts();
    remember();
    syncAccountCurrency();
    updateFields();
    setState(loaded.doc.accounts.length ? '' : 'Nu ai încă niciun cont. Adaugă unul în Portofoliu → Conturi & instrumente.', loaded.doc.accounts.length ? '' : 'err');
    (document.getElementById('qaSave') as HTMLButtonElement).disabled = !loaded.doc.accounts.length;
    if (loaded.doc.accounts.length) field<HTMLSelectElement>('type').focus();
  } catch (e) {
    setState((e as Error).message, 'err');
  }
}
