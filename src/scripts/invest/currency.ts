// Display currency (EUR/RON) for the main amounts, chosen with the header button and remembered per device.
// Pages that follow it: Panou (net worth, portfolio, FI number), Portofoliu (summary), Avere netă (summary + chart).
// They call displayCurrency() when rendering and re-render on onCurrencyChange(). Stored data never changes.
import { DISPLAY_CURRENCY_KEY, parseDisplayCurrency, otherCurrency, type DisplayCurrency } from '../../lib/invest/display-currency';

const root = document.documentElement;
const listeners = new Set<(c: DisplayCurrency) => void>();

export const displayCurrency = (): DisplayCurrency => parseDisplayCurrency(root.getAttribute('data-inv-cur'));

/** Runs `fn` whenever the display currency changes (header button, Avere netă buttons or another tab). */
export function onCurrencyChange(fn: (c: DisplayCurrency) => void) { listeners.add(fn); }

function apply(c: DisplayCurrency) {
  root.setAttribute('data-inv-cur', c);
  const btn = document.getElementById('currencyToggle');
  if (btn) {
    btn.textContent = c;
    btn.setAttribute('aria-label', `Moneda afișată: ${c}. Apasă pentru ${otherCurrency(c)}.`);
  }
  for (const fn of listeners) fn(c);
}

export function setDisplayCurrency(c: DisplayCurrency) {
  try { localStorage.setItem(DISPLAY_CURRENCY_KEY, c); } catch { /* private mode: only this page */ }
  apply(c);
}

export function initCurrency() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(DISPLAY_CURRENCY_KEY); } catch { /* ignore */ }
  apply(parseDisplayCurrency(saved ?? root.getAttribute('data-inv-cur')));
  document.getElementById('currencyToggle')?.addEventListener('click', () => setDisplayCurrency(otherCurrency(displayCurrency())));
  window.addEventListener('storage', e => { if (e.key === DISPLAY_CURRENCY_KEY) apply(parseDisplayCurrency(e.newValue)); });
}
