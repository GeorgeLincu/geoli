// Costuri page — „Compară două fonduri”: the same money in fund A and fund B, after each one's costs.
// Standalone calculator: nothing is saved.
import type { EChartsCoreOption } from 'echarts/core';
import { axisStyle, type ChartTheme } from './charts';
import { chartIn } from './chart-slot';
import { compareFunds, type FundCosts } from '../../lib/invest/costs';
import { eur, axisMoney } from './report-ui';

const form = document.getElementById('fcForm') as HTMLFormElement | null;

const num = (n: string, def: number) => {
  const t = (form!.elements.namedItem(n) as HTMLInputElement).value.replace(/\s/g, '').replace(',', '.');
  if (t === '') return def;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
};

function fund(prefix: 'a' | 'b'): FundCosts {
  return {
    ter: num(`${prefix}Ter`, 0) / 100,
    custody: num(`${prefix}Custody`, 0) / 100,
    buyFeePct: num(`${prefix}FeePct`, 0) / 100,
    buyFeeFixed: num(`${prefix}FeeFixed`, 0),
  };
}

function render() {
  if (!form) return;
  const start = num('start', 10_000), monthly = num('monthly', 300), years = Math.round(num('years', 20)), ret = num('ret', 5) / 100;
  const a = fund('a'), b = fund('b');
  const out = document.getElementById('fcOut')!;
  const bad = [start, monthly, years, ret, a.ter, b.ter, a.custody!, b.custody!, a.buyFeePct!, b.buyFeePct!, a.buyFeeFixed!, b.buyFeeFixed!].some(x => Number.isNaN(x));
  if (bad || !(years > 0 && years <= 60)) { out.textContent = 'Verifică valorile (numere; anii între 1 și 60).'; return; }
  const r = compareFunds({ start, monthly, years, realReturn: ret, a, b });
  const nameA = (form.elements.namedItem('aName') as HTMLInputElement).value.trim() || 'Fondul A';
  const nameB = (form.elements.namedItem('bName') as HTMLInputElement).value.trim() || 'Fondul B';
  const better = r.diff >= 0 ? nameA : nameB;
  const stat = (label: string, v: string) => { const d = document.createElement('div'); const dt = document.createElement('dt'); const dd = document.createElement('dd'); dt.textContent = label; dd.textContent = v; d.append(dt, dd); return d; };
  const stats = document.getElementById('fcStats')!;
  stats.replaceChildren(
    stat(`${nameA} după ${years} ani`, eur(r.finalA)),
    stat(`${nameB} după ${years} ani`, eur(r.finalB)),
    stat('Diferența', `${eur(Math.abs(r.diff))} în favoarea ${better}`),
    stat(`Cât iau costurile: ${nameA}`, eur(r.costA)),
    stat(`Cât iau costurile: ${nameB}`, eur(r.costB)),
  );
  out.textContent = 'Sume în banii de azi (randament real), aceleași contribuții în ambele fonduri. Calcul informativ, nu recomandare.';
  const labels = r.a.map((_, i) => String(i));
  chartIn(document.getElementById('fcChart')!, (t: ChartTheme): EChartsCoreOption => ({
    legend: { top: 0, data: [nameA, nameB, 'Fără costuri'] },
    tooltip: { trigger: 'axis', valueFormatter: (x: unknown) => eur(Number(x)) },
    xAxis: { type: 'category', data: labels, name: 'ani', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: t.muted }, boundaryGap: false, ...axisStyle(t), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(t), axisLabel: { color: t.muted, formatter: axisMoney } },
    series: [
      { name: nameA, type: 'line', showSymbol: false, color: t.series[0], data: r.a.map(Math.round) },
      { name: nameB, type: 'line', showSymbol: false, color: t.series[1], data: r.b.map(Math.round) },
      { name: 'Fără costuri', type: 'line', showSymbol: false, color: t.muted, lineStyle: { type: 'dashed', width: 1 }, data: r.noCost.map(Math.round) },
    ],
  }));
}

if (form) {
  form.addEventListener('input', render);
  form.addEventListener('submit', e => { e.preventDefault(); render(); });
  render();
}
