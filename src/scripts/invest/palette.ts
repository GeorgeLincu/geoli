// Quick search (Ctrl+K / Cmd+K, "/" or the „Caută” button): the invest pages plus a few actions, filtered as
// you type (src/lib/invest/search.ts). Native modal <dialog>: the rest of the page is inert while it is open,
// so focus stays inside; Esc closes and focus returns to where it was. Combobox + listbox pattern for screen readers.
import { allNavItems } from '../../lib/invest/nav';
import { rank, type Searchable } from '../../lib/invest/search';
import { otherCurrency } from '../../lib/invest/display-currency';
import { displayCurrency, setDisplayCurrency } from './currency';
import { openQuickAdd } from './common';

interface Entry extends Searchable { id: string; hint: string; run: () => void }

const go = (href: string) => () => { location.assign(href); };
const click = (id: string) => () => { document.getElementById(id)?.click(); };

function entries(): Entry[] {
  const pages: Entry[] = allNavItems().map(i => ({
    id: `p-${i.key}`, label: i.label, keywords: i.keywords, hint: location.pathname === i.href ? 'pagina curentă' : 'pagină', run: go(i.href),
  }));
  const cur = displayCurrency();
  const actions: Entry[] = [
    { id: 'a-add', label: '+ Tranzacție nouă', keywords: 'adauga cumparare vanzare dividend tranzactie', hint: 'acțiune', run: () => { void openQuickAdd(); } },
    { id: 'a-cur', label: `Arată sumele în ${otherCurrency(cur)}`, keywords: 'moneda eur ron lei euro valuta', hint: 'acțiune', run: () => setDisplayCurrency(otherCurrency(cur)) },
    { id: 'a-discreet', label: 'Mod discret (ascunde sumele)', keywords: 'discret blur ascunde', hint: 'acțiune', run: click('discreetToggle') },
    { id: 'a-theme', label: 'Schimbă tema (luminos / întunecat)', keywords: 'tema dark light intunecat luminos', hint: 'acțiune', run: click('themeToggle') },
    { id: 'a-vault', label: 'Vault', keywords: 'fisiere', hint: 'pagină', run: go('/vault/') },
  ];
  return [...pages, ...actions];
}

let wired = false;
let shown: Entry[] = [];
let active = 0;
let returnFocus: HTMLElement | null = null;

const dialog = () => document.getElementById('palette') as HTMLDialogElement;
const input = () => document.getElementById('paletteInput') as HTMLInputElement;
const list = () => document.getElementById('paletteList') as HTMLUListElement;

function render() {
  shown = rank(input().value, entries(), 12);
  if (active >= shown.length) active = Math.max(0, shown.length - 1);
  const ul = list();
  if (!shown.length) {
    const li = document.createElement('li');
    li.className = 'inv-palette__empty';
    li.textContent = 'Nimic găsit.';
    ul.replaceChildren(li);
    input().removeAttribute('aria-activedescendant');
    return;
  }
  ul.replaceChildren(...shown.map((e, i) => {
    const li = document.createElement('li');
    li.id = `pal-${e.id}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === active));
    const label = document.createElement('span');
    label.textContent = e.label;
    const hint = document.createElement('small');
    hint.textContent = e.hint;
    li.append(label, hint);
    li.addEventListener('click', () => choose(i));
    li.addEventListener('pointermove', () => { if (active !== i) { active = i; mark(); } });
    return li;
  }));
  mark();
}

function mark() {
  const items = list().querySelectorAll<HTMLElement>('[role="option"]');
  items.forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
  const cur = items[active];
  if (cur) { input().setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); }
}

function choose(i: number) {
  const e = shown[i];
  if (!e) return;
  returnFocus = null; // the action decides where focus goes
  dialog().close();
  e.run();
}

function wire() {
  wired = true;
  const d = dialog();
  input().addEventListener('input', () => { active = 0; render(); });
  input().addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(shown.length - 1, active + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); mark(); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); active = 0; mark(); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); active = shown.length - 1; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
  });
  // A tap on the backdrop (outside the box) closes it
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  d.querySelector('[data-close]')?.addEventListener('click', () => d.close());
  d.addEventListener('close', () => { returnFocus?.focus(); returnFocus = null; });
}

export function openPalette() {
  const d = dialog();
  if (!d || d.open) return;
  if (!wired) wire();
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  input().value = '';
  active = 0;
  render();
  d.showModal();
  input().focus();
}
