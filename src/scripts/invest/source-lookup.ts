// „Găsește bursa” in the instrument form: asks the Worker which listings of the ISIN/ticker really return prices
// (`GET /vault/api/invest/market/lookup`) and fills „Sursă preț” with the chosen one.
import { h } from './dom';
import { EXCHANGES, parsePriceSource, type SourceCandidate } from '../../lib/invest/market';
import { apiFetch } from './api-fetch';

const NF = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 4 });
const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

export function initSourceLookup(form: HTMLFormElement) {
  const btn = form.querySelector<HTMLButtonElement>('#findSource');
  const list = form.querySelector<HTMLUListElement>('#sourceCandidates');
  if (!btn || !list) return;
  const field = (n: string) => form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${n}"]`);
  const show = (...items: HTMLElement[]) => { list.replaceChildren(...items); list.hidden = items.length === 0; };
  form.addEventListener('reset', () => show());

  btn.addEventListener('click', async () => {
    const isin = field('isin')?.value.trim() ?? '';
    const ticker = field('ticker')?.value.trim() ?? '';
    const currency = field('currency')?.value ?? '';
    if (!isin && !ticker) { show(h('li', { class: 'pf-lookup__msg' }, 'Scrie întâi tickerul sau ISIN-ul instrumentului.')); return; }
    btn.disabled = true;
    show(h('li', { class: 'pf-lookup__msg' }, 'Caut…'));
    try {
      const qs = new URLSearchParams({ isin, ticker, currency });
      const res = await apiFetch(`/vault/api/invest/market/lookup?${qs}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const body = await res.json().catch(() => null) as { candidates?: SourceCandidate[]; error?: string } | null;
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      const cands = body?.candidates ?? [];
      const working = cands.filter(c => c.ok);
      if (!working.length) {
        show(h('li', { class: 'pf-lookup__msg' }, cands.length
          ? 'Am găsit listări, dar niciuna nu dă prețuri acum. Verifică ISIN-ul sau pune prețul manual în „Cursuri & prețuri”.'
          : 'N-am găsit nimic. Verifică ISIN-ul / tickerul.'));
        return;
      }
      show(...working.map((c, i) => {
        const p = parsePriceSource(c.source);
        const place = p ? EXCHANGES[p.exchange].label : c.place;
        const sameCur = !currency || c.currency === currency;
        const use = h('button', { type: 'button', class: `inv-btn${i === 0 ? ' inv-btn--primary' : ''}` }, 'Folosește');
        use.addEventListener('click', () => {
          const src = field('priceSource');
          if (src) src.value = c.source;
          show(h('li', { class: 'pf-lookup__msg' }, `Sursa „${c.source}” e completată. Apasă „Salvează instrumentul”, apoi „Actualizează acum” în Panou.`));
        });
        return h('li', { class: 'pf-lookup__item' },
          h('span', {},
            h('b', {}, c.source), ` · ${place}${c.place && c.place !== place ? ` (${c.place})` : ''}`,
            h('br'),
            h('small', { class: 'inv-muted' },
              `${c.name ? `${c.name} · ` : ''}${c.lastClose !== undefined ? `${NF.format(c.lastClose)} ${c.currency ?? ''}` : ''}${c.lastDate ? ` la ${fmtDay(c.lastDate)}` : ''}`,
              sameCur ? '' : ` · cotat în ${c.currency}, instrumentul e în ${currency}`)),
          use);
      }));
    } catch (e) {
      show(h('li', { class: 'pf-lookup__msg' }, `Căutarea n-a mers: ${e instanceof Error ? e.message : String(e)}`));
    } finally {
      btn.disabled = false;
    }
  });
}
