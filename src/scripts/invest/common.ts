// Shared bits for every /vault/invest/ page.
import { initTheme } from '../theme';

initTheme();
initDiscreet();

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
