/**
 * 画面のグラフが使う ECharts の部品。最初の読み込みに含めず、グラフを出すときに読む（lazyChart）。
 */
import {
  BarChart,
  BoxplotChart,
  CandlestickChart,
  CustomChart,
  FunnelChart,
  GaugeChart,
  GraphChart,
  HeatmapChart,
  LineChart,
  PieChart,
  RadarChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart
} from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  RadarComponent,
  TooltipComponent,
  VisualMapComponent
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  ScatterChart,
  RadarChart,
  FunnelChart,
  GaugeChart,
  HeatmapChart,
  TreemapChart,
  SunburstChart,
  BoxplotChart,
  CandlestickChart,
  SankeyChart,
  GraphChart,
  CustomChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  RadarComponent,
  VisualMapComponent,
  AriaComponent,
  CanvasRenderer
]);

export { echarts };
