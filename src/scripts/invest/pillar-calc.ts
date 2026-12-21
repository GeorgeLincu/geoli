// Pensie page — „Proiecție Pilon II / Pilon III”: balance at retirement and the yearly payout it allows.
// Starts from the latest values George entered in Portofoliu → Pilon 2/3; nothing is saved unless he presses
// „Folosește în Alte venituri”, which adds an income row on this page (saved with the page's own „Salvează”).
import type { InvestData } from '../../lib/invest/types';
import { projectPillar, yearlyPayout } from '../../lib/invest/pensions';

const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const eur = (n: number) => `${NF0.format(n)} €`;

export interface PillarCtx {
  data: InvestData;
  /** Today's age and retirement age from the plan (null until the plan is filled in) */
  ages: () => { age: number; retirementAge: number } | null;
  /** RON per EUR (latest BNR), for balances kept in lei */
  eurRon: number | null;
  onUse: (kind: 'pillar2' | 'pillar3', yearlyEur: number, startAge: number, endAge: number) => void;
}

/** Latest value of each Pillar 2 / 3 account, summed per pillar, in EUR. */
function balances(ctx: PillarCtx) {
  const out = { pillar2: 0, pillar3: 0, missingFx: false };
  // Latest BNR rate, else the newest manual EUR rate George typed in Portofoliu → Cursuri & prețuri
  const manual = [...(ctx.data.fxRates ?? [])].filter(r => r.currency === 'EUR').sort((x, y) => y.date.localeCompare(x.date))[0];
  const eurRon = ctx.eurRon ?? manual?.ron ?? null;
  for (const acc of ctx.data.accounts.filter(a => a.type === 'pillar2' || a.type === 'pillar3')) {
    const last = (ctx.data.pensionValues ?? []).filter(v => v.accountId === acc.id).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!last) continue;
    let v = last.value;
    if (acc.currency === 'RON') { if (!eurRon) { out.missingFx = true; continue; } v /= eurRon; }
    out[acc.type as 'pillar2' | 'pillar3'] += v;
  }
  return out;
}

export function initPillarCalc(ctx: PillarCtx) {
  const b = balances(ctx);
  for (const kind of ['pillar2', 'pillar3'] as const) {
    const card = document.querySelector<HTMLElement>(`[data-pillar="${kind}"]`);
    if (!card) continue;
    const f = (n: string) => card.querySelector<HTMLInputElement>(`[name="${n}"]`)!;
    const out = card.querySelector<HTMLElement>('.calc-out')!;
    const note = card.querySelector<HTMLElement>('.calc-note')!;
    const use = card.querySelector<HTMLButtonElement>('button')!;
    if (b[kind] > 0) f('balance').placeholder = NF0.format(b[kind]);
    const num = (n: string, def: number) => {
      const t = f(n).value.replace(/\s/g, '').replace(',', '.');
      if (t === '') return def;
      const v = Number(t);
      return Number.isFinite(v) ? v : NaN;
    };
    let last: { yearly: number; start: number; end: number } | null = null;
    const render = () => {
      const a = ctx.ages();
      f('retireAge').placeholder = a ? String(a.retirementAge) : '65';
      const balance = num('balance', b[kind]), monthly = num('monthly', 0), growth = num('growth', 0) / 100;
      const ret = num('ret', 3) / 100, fee = num('fee', 0) / 100, payYears = Math.round(num('payYears', 10));
      const retireAge = Math.round(num('retireAge', a?.retirementAge ?? 65));
      const age = a?.age;
      if ([balance, monthly, growth, ret, fee, payYears, retireAge].some(Number.isNaN) || age === undefined || retireAge <= age || payYears < 1) {
        out.textContent = '—';
        note.textContent = age === undefined ? 'Completează întâi vârsta în pagina Plan.' : 'Verifică valorile (vârsta de pensionare peste vârsta de azi, ani de plată ≥ 1).';
        use.disabled = true; last = null; return;
      }
      const series = projectPillar({ balance, monthly, contributionGrowth: growth, realReturn: ret, fee, years: retireAge - age });
      const final = series[series.length - 1];
      const yearly = yearlyPayout(final, payYears, ret);
      out.textContent = `${eur(final)} la ${retireAge} ani`;
      note.textContent = `≈ ${eur(yearly)} pe an (${eur(yearly / 12)} pe lună) timp de ${payYears} ani, în banii de azi, înainte de impozit${b.missingFx ? ' · lipsește cursul BNR pentru soldurile în lei' : ''}.`;
      use.disabled = false;
      last = { yearly, start: retireAge, end: retireAge + payYears - 1 };
    };
    card.addEventListener('input', render);
    use.addEventListener('click', () => { if (last) ctx.onUse(kind, Math.round(last.yearly), last.start, last.end); });
    render();
  }
}
