// The ECharts runtime, tree-shaken and self-hosted. Loaded on demand by charts.ts (dynamic import) the first
// time a chart scrolls into view, so pages without a visible chart never download it.
import * as echarts from 'echarts/core';
import { LineChart, BarChart, PieChart, HeatmapChart, SunburstChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, MarkAreaComponent, VisualMapComponent, TitleComponent, GraphicComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  LineChart, BarChart, PieChart, HeatmapChart, SunburstChart, ScatterChart,
  GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, MarkAreaComponent, VisualMapComponent, TitleComponent, GraphicComponent,
  CanvasRenderer,
]);

export const init = (el: HTMLElement) => echarts.init(el, undefined, { renderer: 'canvas' });
