// Plan page — „Calculatoare rapide”: required contribution, time to an amount, cost of delay.
// Uses the plan's current inputs as defaults; nothing here is saved.
import { requiredMonthly, yearsToAmount, costOfDelay, fiNumber, type PlanInputs } from '../../lib/invest/projection';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const eur = (n: number) => `${NF0.format(n)} €`;

let inp: PlanInputs | null = null;

function num(id: string): number | undefined {
  const t = $<HTMLInputElement>(id).value.trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
const setPh = (id: string, v: string) => { $<HTMLInputElement>(id).placeholder = v; };

function render() {
  const box = $('calcBox');
  if (!box) return;
  box.hidden = !inp;
  if (!inp) return;
  const fi = fiNumber(inp.spending, inp.swr);
  const retireAge = inp.age + inp.yearsToInvest;
  setPh('cTarget', NF0.format(fi));
  setPh('cAge', String(retireAge));
  setPh('cAmount', NF0.format(fi));
  setPh('cDelay', '5');

  // 1. Monthly contribution needed
  const target = num('cTarget') ?? fi;
  const age = num('cAge') ?? retireAge;
  const m = requiredMonthly(inp, target, age - inp.age);
  $('rNeed').textContent = m === null ? 'alege o vârstă mai mare decât azi' : m === 0 ? 'nimic în plus: capitalul de azi ajunge' : `${eur(m)} / lună`;
  $('rNeedNote').textContent = m === null ? '' : `pentru ${eur(target)} la ${age} ani · azi pui ${eur(inp.monthlyContribution)} / lună${inp.contributionGrowth ? `, crescând cu ${NF1.format(inp.contributionGrowth * 100)}% pe an` : ''}`;

  // 2. When do I reach an amount
  const amount = num('cAmount') ?? fi;
  const y = yearsToAmount(inp, amount);
  $('rWhen').textContent = y === null ? 'nu în următorii 100 de ani' : y === 0 ? 'deja atins' : `în ${NF1.format(y)} ani`;
  $('rWhenNote').textContent = y === null || y === 0 ? '' : `la ~${NF0.format(inp.age + y)} ani, cu contribuția și randamentul din plan`;

  // 3. Cost of delay
  const delay = Math.max(0, Math.round(num('cDelay') ?? 5));
  const c = costOfDelay(inp, inp.yearsToInvest, delay);
  $('rDelay').textContent = `${eur(c.lost)} mai puțin`;
  $('rDelayNote').textContent = `la ${retireAge} ani: ${eur(c.delayed)} în loc de ${eur(c.onTime)}${c.catchUpMonthly !== null && delay > 0 ? `; ca să ajungi totuși la ${eur(c.onTime)} ar trebui ~${eur(c.catchUpMonthly)} / lună după amânare` : ''}`;
}

/** Called by plan.ts whenever the plan inputs change. */
export function updatePlanCalc(next: PlanInputs | null) {
  inp = next;
  render();
}

for (const id of ['cTarget', 'cAge', 'cAmount', 'cDelay']) $(id)?.addEventListener('input', render);
