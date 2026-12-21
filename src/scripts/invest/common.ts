// Shared bits for every /vault/invest/ page.
import { initTheme } from '../theme';
import { initCurrency } from './currency';

initTheme();
initDiscreet();
initCurrency();
initDropdowns();
initQuickTools();

/** "Mod discret": blurs every amount (CSS in invest.css); the class is set before paint by /invest-init.js. */
function initDiscreet() {
  const KEY = 'geoli-invest-discreet';
  const btn = document.getElementById('discreetToggle');
  const root = document.documentElement;
  const sync = () => btn?.setAttribute('aria-pressed', String(root.classList.contains('inv-discreet')));
  sync();
  btn?.addEventListener('click', () => {
    const on = root.classList.toggle('inv-discreet');
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: only this page */ }
    sync();
  });
  // Another tab changed it
  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    root.classList.toggle('inv-discreet', e.newValue === '1');
    sync();
  });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** Short status message at the bottom of the page. */
export function toast(message: string, kind: 'ok' | 'err' = 'ok') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.dataset.kind = kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'err' ? 8000 : 3500);
}

export const fmtEur = (n: number) =>
  new Intl.NumberFormat('ro-RO', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
export const fmtDateTime = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

/** „Mai mult” drop-down: closes on a click outside, on Esc and after choosing a page. */
function initDropdowns() {
  const menus = [...document.querySelectorAll<HTMLDetailsElement>('details[data-dropdown]')];
  if (!menus.length) return;
  document.addEventListener('click', e => {
    for (const d of menus) if (d.open && !d.contains(e.target as Node)) d.open = false;
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    for (const d of menus) if (d.open) { d.open = false; d.querySelector('summary')?.focus(); }
  });
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement);

/**
 * Quick search (Ctrl+K / Cmd+K, or "/" outside a field, or the „Caută” button) and quick add („+ Tranzacție”).
 * Their code is loaded the first time they are opened, so pages stay light.
 */
function initQuickTools() {
  const openPalette = () => import('./palette').then(m => m.openPalette()).catch(() => toast('Căutarea nu s-a putut încărca. Reîncarcă pagina.', 'err'));
  document.getElementById('paletteBtn')?.addEventListener('click', openPalette);
  for (const b of document.querySelectorAll<HTMLElement>('[data-quick-add]')) b.addEventListener('click', () => { void openQuickAdd(); });
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); void openPalette(); return; }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) { e.preventDefault(); void openPalette(); }
  });
}

export function openQuickAdd() {
  return import('./quick-add').then(m => m.openQuickAdd()).catch(() => toast('Formularul nu s-a putut încărca. Reîncarcă pagina.', 'err'));
}
