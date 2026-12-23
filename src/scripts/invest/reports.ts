// /vault/invest/rapoarte/ — list of the years with their main figures; saves missing year-end snapshots.
import type { EChartsCoreOption } from 'echarts/core';
import { toast } from './common';
import { axisStyle, type ChartTheme } from './charts';
import { chartIn } from './chart-slot';
import { loadReportContext, ensureSnapshots, snapshotOf, saveData, type ReportContext } from './report-data';
import { yearFigures, realOf, benchmarkReturn, yearEnd, allocationByYear, type YearFigures, type AllocationBy } from '../../lib/invest/report';
import { ASSET_CLASS_LABEL, REGION_LABEL } from '../../lib/invest/labels';
import type { AssetClass, Region } from '../../lib/invest/types';
import { isEdited } from '../../lib/invest/snapshots';
import { eur, signedEur, pct, fmtDate, axisMoney, el, byId, trendClass, row } from './report-ui';
import { apiFetch } from './api-fetch';

async function main() {
  const state = byId('rpState')!;
  void initMonthly();
  try {
    const ctx = await loadReportContext();
    initBenchmark(ctx);
    if (!ctx.history) {
      state.textContent = 'Încă nu există tranzacții. Adaugă-le în Portofoliu; rapoartele apar automat pentru fiecare an.';
      return;
    }
    try {
      const made = await ensureSnapshots(ctx);
      if (made.length) toast(`Instantaneu de 31 decembrie salvat sau recalculat pentru ${made.join(', ')}.`);
    } catch (e) {
      toast(`Instantaneele nu au putut fi salvate: ${(e as Error).message}`, 'err');
    }
    const figs = ctx.years.map(y => yearFigures(ctx.data, ctx.fx, ctx.history!, y)).filter((f): f is YearFigures => !!f);
    const body = byId<HTMLTableElement>('rpList')!.tBodies[0];
    body.replaceChildren(...figs.map(f => {
      const snap = snapshotOf(ctx, f.year);
      const link = el('a', f.complete ? String(f.year) : `${f.year} (în curs)`);
      link.href = `/vault/invest/rapoarte/${f.year}/`;
      const real = f.complete ? realOf(f.twr, snap?.inflation) : null;
      const cell = (text: string, x: number | null) => el('span', text, trendClass(x));
      const snapText = !f.complete ? `până la ${fmtDate(f.end)}` : !snap ? 'lipsă' : isEdited(snap) ? 'salvat, corectat' : 'salvat';
      const bm = benchmarkReturn(ctx.data.instruments.find(i => i.id === ctx.data.settings.benchmarkInstrumentId), { fx: ctx.fx, prices: ctx.prices }, yearEnd(f.year - 1), f.end);
      const tr = row(link, [
        eur(f.endEur), signedEur(f.netContributions), cell(signedEur(f.market), f.market),
        cell(pct(f.twr, true), f.twr), cell(pct(f.xirr, true), f.xirr), cell(pct(real, true), real),
        cell(bm ? pct(bm.ret, true) : '—', bm?.ret ?? null),
      ]);
      const td = el('td', snapText);
      tr.append(td);
      return tr;
    }));
    byId('rpListCard')!.hidden = false;
    state.textContent = '';
    state.hidden = true;

    // Year-end value vs cumulative net contributions (same unit, one axis)
    const asc = [...figs].reverse();
    let cum = 0;
    const cumContrib = asc.map(f => (cum += f.netContributions));
    byId('rpChartCard')!.hidden = false;
    chartIn(byId('rpYearsChart')!, (t: ChartTheme): EChartsCoreOption => ({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => eur(Number(v)) },
      legend: { top: 0, data: ['Valoare la sfârșit', 'Contribuții nete cumulate'] },
      xAxis: { type: 'category', data: asc.map(f => (f.complete ? String(f.year) : `${f.year}*`)), ...axisStyle(t), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: axisMoney } },
      series: [
        { name: 'Valoare la sfârșit', type: 'bar', data: asc.map(f => Math.round(f.endEur)), color: t.series[0] },
        { name: 'Contribuții nete cumulate', type: 'line', data: cumContrib.map(Math.round), color: t.series[1], symbol: 'circle' },
      ],
    }));
    renderYearReturns(ctx, asc);
    renderYearAllocation(ctx);
  } catch (e) {
    state.textContent = `Rapoartele nu au putut fi calculate: ${(e as Error).message}`;
  }
}

void main();

// ─── Return of every year (TWR vs benchmark) ───

function renderYearReturns(ctx: ReportContext, asc: YearFigures[]) {
  const card = byId('rpRetCard');
  if (!card || !asc.length) return;
  const bench = ctx.data.instruments.find(i => i.id === ctx.data.settings.benchmarkInstrumentId);
  const bm = asc.map(f => benchmarkReturn(bench, { fx: ctx.fx, prices: ctx.prices }, yearEnd(f.year - 1), f.end)?.ret ?? null);
  const p100 = (x: number | null) => (x === null ? null : +(x * 100).toFixed(2));
  card.hidden = false;
  chartIn(byId('rpRetChart')!, (t: ChartTheme): EChartsCoreOption => ({
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(1).replace('.', ',')}%`) },
    legend: { top: 0, data: bench ? ['Portofoliu (TWR)', `Referință (${bench.ticker || bench.name})`] : ['Portofoliu (TWR)'] },
    xAxis: { type: 'category', data: asc.map(f => (f.complete ? String(f.year) : `${f.year}*`)), ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: '{value}%' } },
    series: [
      { name: 'Portofoliu (TWR)', type: 'bar', data: asc.map(f => p100(f.twr)), color: t.series[0] },
      ...(bench ? [{ name: `Referință (${bench.ticker || bench.name})`, type: 'bar', data: bm.map(p100), color: t.series[1] }] : []),
    ],
  }));
}

// ─── Allocation at every 31 December ───

function renderYearAllocation(ctx: ReportContext) {
  const card = byId('rpAlCard');
  const select = byId<HTMLSelectElement>('rpAlBy');
  if (!card || !select || !ctx.history) return;
  const inst = new Map(ctx.data.instruments.map(i => [i.id, i]));
  const acc = new Map(ctx.data.accounts.map(a => [a.id, a]));
  const label = (by: AllocationBy, k: string) =>
    by === 'class' ? ASSET_CLASS_LABEL[k as AssetClass] ?? k
      : by === 'region' ? REGION_LABEL[k as Region] ?? k
        : by === 'account' ? acc.get(k)?.name ?? k
          : k.startsWith('cash:') ? `Cash ${k.slice(5)}` : (inst.get(k)?.ticker || inst.get(k)?.name || k);
  const draw = () => {
    const by = select.value as AllocationBy;
    const { keys, rows } = allocationByYear(ctx.history!, ctx.years, by);
    if (!rows.length) return;
    card.hidden = false;
    const years = rows.map(r => (r.complete ? String(r.year) : `${r.year}*`));
    const share = (r: typeof rows[number], k: string) => (r.totalEur ? (r.values[k] ?? 0) / r.totalEur : 0);
    chartIn(byId('rpAlChart')!, (t: ChartTheme): EChartsCoreOption => ({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => `${Number(v).toFixed(1).replace('.', ',')}%` },
      legend: { top: 0, type: 'scroll', data: keys.map(k => label(by, k)) },
      grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: years, ...axisStyle(t), splitLine: { show: false } },
      yAxis: { type: 'value', max: 100, ...axisStyle(t), axisLabel: { color: t.muted, formatter: '{value}%' } },
      series: keys.map((k, i) => ({
        name: label(by, k), type: 'bar', stack: 'al', barMaxWidth: 56,
        data: rows.map(r => +(share(r, k) * 100).toFixed(2)), color: t.series[i % t.series.length],
      })),
    }));
    const table = byId<HTMLTableElement>('rpAlTable')!;
    const head = el('tr');
    const th0 = el('th', by === 'class' ? 'Clasă' : by === 'region' ? 'Regiune' : by === 'account' ? 'Cont' : 'Instrument'); th0.scope = 'col';
    head.append(th0, ...years.map(y => { const th = el('th', y, 'num'); th.scope = 'col'; return th; }));
    const thead = el('thead'); thead.append(head);
    const tbody = el('tbody');
    tbody.append(...keys.map(k => row(label(by, k), rows.map(r => (r.values[k] ? pct(share(r, k)) : '—')), { num: true })));
    tbody.append(row('Total', rows.map(r => eur(r.totalEur)), { num: true, cls: 'rp-total' }));
    table.replaceChildren(thead, tbody);
  };
  select.addEventListener('change', draw);
  draw();
}

// ─── Benchmark picker ───

function initBenchmark(ctx: ReportContext) {
  const card = byId('bmCard');
  const form = byId<HTMLFormElement>('bmForm');
  if (!card || !form) return;
  const select = form.elements.namedItem('instrumentId') as HTMLSelectElement;
  const none = el('option', '— niciunul —'); none.value = '';
  const opts = [...ctx.data.instruments]
    .sort((a, b) => (a.ticker || a.name).localeCompare(b.ticker || b.name))
    .map(i => { const o = el('option', `${i.ticker ? `${i.ticker} · ` : ''}${i.name}${i.priceSource ? '' : ' (fără sursă automată)'}`); o.value = i.id; return o; });
  select.replaceChildren(none, ...opts);
  select.value = ctx.data.settings.benchmarkInstrumentId ?? '';
  card.hidden = !ctx.dataExists;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const settings = { ...ctx.data.settings };
    if (select.value) settings.benchmarkInstrumentId = select.value; else delete settings.benchmarkInstrumentId;
    try {
      await saveData(ctx, { ...ctx.data, settings });
      toast('Indicele de referință a fost salvat.');
      setTimeout(() => location.reload(), 500);
    } catch (err) { toast((err as Error).message, 'err'); }
  });
}

// ─── Monthly e-mail ───

interface MonthlyInfo {
  settings: { version: 1; enabled: boolean; includeAmounts: boolean };
  state: { lastSent?: string; log: { at: string; month: string; ok: boolean; message?: string }[] };
  email: { configured: boolean; to: string };
}

async function monthlyApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(`/vault/api/invest/monthly${path}`, {
    cache: 'no-store', ...init, headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = await res.json().catch(() => ({})) as T & { error?: string; problems?: string[] };
  if (!res.ok) throw new Error([body.error || `Eroare ${res.status}`, ...(body.problems ?? [])].join(': '));
  return body;
}

async function initMonthly() {
  const form = byId<HTMLFormElement>('moForm');
  const state = byId('moState');
  if (!form || !state) return;
  const box = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
  const show = (info: MonthlyInfo) => {
    box('enabled').checked = info.settings.enabled;
    box('includeAmounts').checked = info.settings.includeAmounts;
    const last = info.state.log[0];
    state.textContent = [
      info.email.configured ? `Se trimite la ${info.email.to}.` : 'Trimiterea de e-mail nu e configurată pe server.',
      info.state.lastSent ? `Ultimul rezumat: luna ${info.state.lastSent}.` : '',
      last && !last.ok ? `Ultima încercare a eșuat: ${last.message ?? ''}` : '',
    ].filter(Boolean).join(' ');
  };
  try { show(await monthlyApi<MonthlyInfo>('')); } catch (e) { state.textContent = (e as Error).message; }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await monthlyApi('/settings', { method: 'PUT', body: JSON.stringify({ version: 1, enabled: box('enabled').checked, includeAmounts: box('includeAmounts').checked }) });
      toast('Setările rezumatului lunar au fost salvate.');
      show(await monthlyApi<MonthlyInfo>(''));
    } catch (err) { toast((err as Error).message, 'err'); }
  });
  byId('moTest')?.addEventListener('click', async () => {
    try {
      const r = await monthlyApi<{ to: string; month: string }>('/test', { method: 'POST' });
      toast(`Test trimis la ${r.to} (luna ${r.month}).`);
    } catch (err) { toast((err as Error).message, 'err'); }
  });
}
