// ECharts, tree-shaken and self-hosted (no CDN, so the CSP stays 'self'). Colours come from CSS variables,
// so charts follow light/dark automatically. Register more chart types in charts-engine.ts.
//
// Shared look (dataviz rules, applied to every chart through mountChart):
//   - categorical colours --inv-c1…c8 in fixed order (validated palette, see invest.css)
//   - thin marks: 2px lines, ≥ 8px markers, 4px rounded bar ends, a surface-coloured gap between stacked segments
//   - recessive axes and grid; text in text colours, never in series colours
//   - crosshair tooltip on line/area/bar charts, confined to the chart (phones)
// The ECharts runtime lives in charts-engine.ts and is imported lazily (see mountChart): this module only holds
// the shared look, so importing it costs a few hundred bytes, not the whole chart library.
import type { EChartsCoreOption, EChartsType } from 'echarts/core';

export interface ChartTheme {
  text: string; muted: string; border: string; bg: string; font: string;
  /** Surface behind the chart (used for gaps between stacked marks) */
  surface: string;
  /** Categorical series colours (--inv-c1 … --inv-c8), fixed order */
  series: string[];
  /** Diverging poles and neutral midpoint (negative ↔ positive) */
  neg: string; mid: string; pos: string;
  ok: string; warn: string; err: string;
}

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function readTheme(): ChartTheme {
  return {
    text: cssVar('--text'), muted: cssVar('--text-muted'), border: cssVar('--border-h'), bg: cssVar('--inv-panel'),
    surface: cssVar('--inv-surface') || cssVar('--inv-panel'),
    font: cssVar('--font-sans') || 'system-ui, sans-serif',
    series: [1, 2, 3, 4, 5, 6, 7, 8].map(i => cssVar(`--inv-c${i}`)),
    neg: cssVar('--inv-neg'), mid: cssVar('--inv-mid'), pos: cssVar('--inv-pos'),
    ok: cssVar('--ok-text'), warn: cssVar('--warn-text'), err: cssVar('--err-text'),
  };
}

/** Defaults every chart shares (text colours, font, grid, legend, tooltip). */
export function baseOption(t: ChartTheme): EChartsCoreOption {
  return {
    color: t.series,
    backgroundColor: 'transparent',
    textStyle: { color: t.text, fontFamily: t.font },
    grid: { left: 8, right: 16, top: 40, bottom: 8, containLabel: true },
    legend: {
      top: 0, type: 'scroll', textStyle: { color: t.muted }, icon: 'roundRect', itemWidth: 12, itemHeight: 8,
      pageIconColor: t.muted, pageTextStyle: { color: t.muted },
    },
    tooltip: {
      trigger: 'axis', confine: true, backgroundColor: t.bg, borderColor: t.border,
      textStyle: { color: t.text, fontFamily: t.font },
      axisPointer: { type: 'line', lineStyle: { color: t.muted, width: 1, type: 'dashed' }, shadowStyle: { color: t.border, opacity: 0.25 } },
    },
  };
}

export const axisStyle = (t: ChartTheme) => ({
  axisLine: { lineStyle: { color: t.border } },
  axisTick: { show: false },
  axisLabel: { color: t.muted },
  splitLine: { lineStyle: { color: t.border, opacity: 0.5 } },
});

type AnySeries = Record<string, unknown> & { type?: string; stack?: string; itemStyle?: Record<string, unknown>; lineStyle?: Record<string, unknown> };

/** Applies the shared mark specs to series that don't set their own. */
export function markDefaults(series: unknown, t: ChartTheme): unknown {
  if (!Array.isArray(series)) return series;
  return series.map((raw: AnySeries) => {
    const s: AnySeries = { ...raw };
    if (s.type === 'line') {
      s.lineStyle = { width: 2, ...(s.lineStyle ?? {}) };
      if (s.symbolSize === undefined) s.symbolSize = 8;
      if (s.emphasis === undefined) s.emphasis = { focus: 'series' };
    } else if (s.type === 'bar') {
      const item = { ...(s.itemStyle ?? {}) };
      if (s.stack) {
        if (item.borderColor === undefined) { item.borderColor = t.surface; item.borderWidth = 1; }
      } else if (item.borderRadius === undefined) item.borderRadius = [4, 4, 0, 0];
      s.itemStyle = item;
      if (s.barMaxWidth === undefined) s.barMaxWidth = 48;
    }
    return s;
  });
}

const mounted: (() => void)[] = [];
/** Charts waiting to scroll into view: element → mount function. */
const pending = new Map<HTMLElement, () => void>();
let eager = false;

type Engine = typeof import('./charts-engine');
let enginePromise: Promise<Engine> | null = null;
/** Loads the ECharts runtime once (a separate chunk). */
const loadEngine = () => (enginePromise ??= import('./charts-engine'));

let io: IntersectionObserver | null = null;
function watch(el: HTMLElement, start: () => void) {
  if (eager || typeof IntersectionObserver === 'undefined') { start(); return; }
  pending.set(el, start);
  io ??= new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const go = pending.get(e.target as HTMLElement);
      io?.unobserve(e.target);
      pending.delete(e.target as HTMLElement);
      go?.();
    }
  }, { rootMargin: '300px 0px' });
  io.observe(el);
}

/** Mounts every chart still waiting to scroll into view (printing needs them all). */
export function mountAllNow() {
  eager = true;
  const all = [...pending.entries()];
  pending.clear();
  for (const [el, go] of all) { io?.unobserve(el); go(); }
  return loadEngine();
}

/** Re-renders every chart on the page (e.g. after forcing the light theme for printing). */
export const rerenderAll = () => mounted.forEach(f => f());

/**
 * Printing (button or Ctrl+P) always uses the light theme: charts are canvas bitmaps, so they are redrawn in
 * light colours before printing and restored afterwards. Pages that print mount all their charts up front
 * (lazy loading would leave the ones below the fold empty on paper).
 */
export function installPrintTheme() {
  void mountAllNow();
  const root = document.documentElement;
  let prev: string | null | undefined;
  window.addEventListener('beforeprint', () => {
    prev = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'light');
    rerenderAll();
  });
  window.addEventListener('afterprint', () => {
    if (prev === undefined) return;
    if (prev === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', prev);
    prev = undefined;
    rerenderAll();
  });
}

/**
 * Mounts a chart. `build` returns the option for the current theme; it re-runs when the theme changes.
 * Call `update()` to re-render after the data changed.
 *
 * Lazy: ECharts is downloaded and the chart created only when `el` comes near the viewport (a chart in a
 * hidden tab waits until the tab is shown). `update()` before that is a no-op; the first render uses the
 * latest data anyway, because `build` is called then.
 */
export function mountChart(el: HTMLElement, build: (t: ChartTheme) => EChartsCoreOption) {
  let chart: EChartsType | null = null;
  const render = () => {
    if (!chart) return;
    const t = readTheme();
    const base = baseOption(t) as Record<string, unknown>;
    const own = build(t) as Record<string, unknown>;
    const opt = { ...base, ...own } as EChartsCoreOption & { series?: unknown };
    // A chart's own legend/tooltip extend the shared ones (scrolling legend, confined tooltip) instead of replacing them
    for (const k of ['legend', 'tooltip'] as const) {
      const b = base[k], o = own[k];
      if (o && typeof o === 'object' && !Array.isArray(o) && b && typeof b === 'object') (opt as Record<string, unknown>)[k] = { ...b, ...o };
    }
    opt.series = markDefaults(opt.series, t);
    chart.setOption(opt, { notMerge: true });
  };

  el.setAttribute('aria-busy', 'true');
  watch(el, () => {
    loadEngine().then(engine => {
      const c = engine.init(el);
      chart = c;
      el.removeAttribute('aria-busy');
      render();
      mounted.push(() => { render(); c.resize(); });
      new ResizeObserver(() => c.resize()).observe(el);
      new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', render);
    }).catch(() => {
      el.removeAttribute('aria-busy');
      el.textContent = 'Graficul nu s-a putut încărca. Reîncarcă pagina.';
    });
  });

  return { update: render };
}

/** Empty-state option ("no data yet") in muted text. */
export const emptyChart = (t: ChartTheme, text: string): EChartsCoreOption => ({
  title: { text, left: 'center', top: 'middle', textStyle: { color: t.muted, fontSize: 14, fontWeight: 'normal' } },
  xAxis: { show: false }, yAxis: { show: false }, series: [],
});
