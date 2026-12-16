import { Chart } from "@cloudflare/kumo";
import { useEffect, useState, type ComponentProps } from "react";

type Echarts = typeof import("./echartsSetup").echarts;

let loaded: Echarts | null = null;
let loading: Promise<Echarts> | null = null;

function loadEcharts(): Promise<Echarts> {
  loading ??= import("./echartsSetup").then((module) => (loaded = module.echarts));
  return loading;
}

/** Kumo の Chart。ECharts は最初の読み込みに含めず、グラフを出すときに読む。読むまでは同じ高さの空きを置く。 */
export function LazyChart(props: Omit<ComponentProps<typeof Chart>, "echarts">) {
  const [echarts, setEcharts] = useState<Echarts | null>(loaded);
  useEffect(() => {
    if (echarts) return;
    let live = true;
    void loadEcharts().then((module) => {
      if (live) setEcharts(module);
    });
    return () => {
      live = false;
    };
  }, [echarts]);
  if (!echarts) return <div aria-hidden style={{ height: props.height }} />;
  return <Chart {...props} echarts={echarts} />;
}
