// /vault/invest/ dashboard — "Obiective apropiate": the 3 nearest open goals with progress, status and the monthly
// amount needed. Hidden while there are no open goals. Details on /vault/invest/obiective/.
import { loadDocOnce, loadMarketOnce } from './api';
import { h, todayIso, fmtDate } from './dom';
import { goalContext, goalMarketYears } from './goals-data';
import { GOAL_STATE_LABEL, goalStatus, nearestGoals } from '../../lib/invest/goals';

const NF0 = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const eur = (n: number | null) => (n === null || !Number.isFinite(n) ? '—' : `${NF0.format(n)} €`);

async function run() {
  const card = document.getElementById('goalsCard');
  const list = document.getElementById('dbGoals');
  if (!card || !list) return;
  const today = todayIso();
  const data = await loadDocOnce('data');
  if (!data.exists) return;
  const open = nearestGoals(data.doc.goals ?? [], 3);
  if (!open.length) return;
  const market = await loadMarketOnce(goalMarketYears(data.doc, today)).catch(() => ({ fx: [], prices: [] }));
  const ctx = goalContext(data.doc, market, today);
  list.replaceChildren(...open.map(g => {
    const s = goalStatus(g, { data: data.doc, values: ctx.values, planReturn: ctx.plan.nominal, today });
    const bar = h('span');
    bar.style.width = `${Math.round((s.progress ?? 0) * 100)}%`;
    const need = s.state === 'reached' ? 'atins' : s.required === null ? '' : s.required === 0 ? 'nu mai e nevoie de depuneri' : `necesar ${eur(s.required)}/lună`;
    return h('li', { class: 'db-goals__item' },
      h('div', { class: 'db-goals__row' },
        h('a', { href: `/vault/invest/obiective/?id=${encodeURIComponent(g.id)}` }, g.name),
        h('span', { class: `gl-badge gl-badge--${s.state}` }, GOAL_STATE_LABEL[s.state])),
      s.target.amount !== null ? h('div', { class: 'gl-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round((s.progress ?? 0) * 100)), 'aria-label': `Progres ${g.name}` }, bar) : null,
      h('span', { class: 'db-goals__sub', 'data-amount': '' },
        [`${eur(s.current)} din ${eur(s.target.amount)}`, `până la ${fmtDate(g.targetDate)}`, need].filter(Boolean).join(' · ')));
  }));
  card.hidden = false;
}

run().catch(() => { /* the card stays hidden; the Obiective page shows the error */ });
