// /vault/invest/ dashboard — Phase 8 stress test: an instant fall per asset class applied to today's values.
// The dashboard computes today's values once and calls renderStress(); the shocks are remembered per device.
import { stressTest, normalizeShocks, SHOCK_KEYS, DEFAULT_SHOCKS, partsFromClasses, type Shocks, type ShockKey } from '../../lib/invest/stress';
import { COMPOSITION_LABEL, type CompositionKey, type FiProgress } from '../../lib/invest/report';
import { triggeredCrashRules } from '../../lib/invest/ips-checks';
import type { AssetClass, IpsRules } from '../../lib/invest/types';
import { eur, pct, NF0, NF1, el, byId, kpi, row } from './report-ui';

export interface StressContext {
  /** Net worth today by composition key (EUR), see netWorthComposition */
  netWorth: Partial<Record<CompositionKey, number>>;
  /** Portfolio (report scope, no Pillar 2/3) today by asset class (EUR) */
  portfolio: Partial<Record<AssetClass, number>>;
  /** FI progress for a given portfolio value (null = Plan not filled in) */
  fiFor: (capital: number) => FiProgress | null;
  monthlyContribution?: number;
  ipsRules: IpsRules | null;
}

const KEY = 'geoli-invest-stress';

function loadShocks(): Shocks {
  try { const raw = localStorage.getItem(KEY); if (raw) return normalizeShocks(JSON.parse(raw)); } catch { /* ignore */ }
  return { ...DEFAULT_SHOCKS };
}
function storeShocks(s: Shocks) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

const input = (k: ShockKey) => byId<HTMLInputElement>(`st-${k}`);

function readInputs(): Shocks {
  const raw: Record<string, number> = {};
  for (const k of SHOCK_KEYS) {
    const v = Number((input(k)?.value ?? '').replace(',', '.'));
    raw[k] = Number.isFinite(v) ? v / 100 : 0;
  }
  return normalizeShocks(raw);
}

function writeInputs(s: Shocks) {
  for (const k of SHOCK_KEYS) { const i = input(k); if (i) i.value = s[k] ? NF1.format(s[k]! * 100).replace(/,0$/, '') : ''; }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-st-preset]')) {
    b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.stPreset) - (s.equity ?? 0)) < 1e-9));
  }
}

const lossText = (loss: number, share: number) => (loss > 0.5 ? ` · −${eur(loss)} (${pct(share)})` : ' · fără pierdere');

function render(ctx: StressContext, s: Shocks) {
  const nw = stressTest(ctx.netWorth, s);
  const port = stressTest(partsFromClasses(ctx.portfolio), s);
  const kpis = byId('stKpis')!;
  const tiles = [
    kpi('Avere netă după', eur(nw.after), { hero: true, note: `acum ${eur(nw.before)}${lossText(nw.loss, nw.lossPct)}`, cls: nw.loss > 0.5 ? 'is-down' : '' }),
    kpi('Portofoliu după', eur(port.after), { note: `acum ${eur(port.before)}${lossText(port.loss, port.lossPct)}`, cls: port.loss > 0.5 ? 'is-down' : '' }),
  ];
  const fiNow = ctx.fiFor(port.before), fiAfter = ctx.fiFor(port.after);
  if (fiNow && fiAfter) {
    const yrs = (f: FiProgress) => (f.yearsToFI === 0 ? 'atins' : NF1.format(f.yearsToFI!));
    const years = fiNow.yearsToFI !== null && fiAfter.yearsToFI !== null ? ` · ani până la FI: ${yrs(fiNow)} → ${yrs(fiAfter)}` : '';
    tiles.push(kpi('Progres FI după', pct(fiAfter.progress), { note: `acum ${pct(fiNow.progress)}${years}` }));
  }
  if (ctx.monthlyContribution && ctx.monthlyContribution > 0 && nw.loss > 0.5) {
    tiles.push(kpi('Pierderea, în contribuții', `${NF0.format(nw.loss / ctx.monthlyContribution)} luni`, { note: `la ${eur(ctx.monthlyContribution)} pe lună (din Plan)` }));
  }
  kpis.replaceChildren(...tiles);

  const tbody = byId<HTMLTableElement>('stTable')!.tBodies[0];
  tbody.replaceChildren(...nw.lines.map(l => row(COMPOSITION_LABEL[l.key], [
    eur(l.before), (SHOCK_KEYS as readonly string[]).includes(l.key) && s[l.key as ShockKey] ? `−${pct(s[l.key as ShockKey]!)}` : '—', eur(l.after),
  ])));
  byId('stTable')!.hidden = !nw.lines.length;

  // George's own IPS crash rules that such a fall would reach (they are measured from the high, not from today)
  const ipsBox = byId('stIps')!;
  const rules = ctx.ipsRules?.crash?.rules ?? [];
  const hit = s.equity ? triggeredCrashRules(rules, s.equity) : [];
  ipsBox.hidden = !hit.length;
  ipsBox.replaceChildren(...(hit.length ? [
    el('strong', 'Ce ți-ai scris în IPS pentru o astfel de scădere:'),
    ...[...hit].reverse().map(r => el('span', `−${pct(r.dropPct)}: ${r.action?.trim() || '(fără text)'}${r.extraAmount ? ` · în plus ${eur(r.extraAmount)}` : ''}`)),
    el('small', 'Pragurile din IPS se măsoară de la maxim; aici scăderea e față de prețul de azi.'),
  ] : []));
  byId('stState')!.textContent = nw.before <= 0 && port.before <= 0 ? 'Încă nu există valori de testat.' : '';
}

/** Called by the dashboard once today's values are known. */
export function renderStress(ctx: StressContext) {
  const card = byId('stressCard');
  if (!card) return;
  let shocks = loadShocks();
  writeInputs(shocks);
  render(ctx, shocks);
  const update = (s: Shocks) => { shocks = s; storeShocks(s); writeInputs(s); render(ctx, s); };
  for (const b of card.querySelectorAll<HTMLButtonElement>('[data-st-preset]')) {
    b.addEventListener('click', () => update({ ...shocks, equity: Number(b.dataset.stPreset) }));
  }
  for (const k of SHOCK_KEYS) input(k)?.addEventListener('change', () => update(readInputs()));
  byId('stReset')?.addEventListener('click', () => update({ ...DEFAULT_SHOCKS }));
}
