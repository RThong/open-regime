import { useRef, useState } from 'react';
import { SquarePen } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { openInEditor } from './openInEditor';
import type { Interval } from '../../hooks/interval';
import { type ChartDoc, type Layer, setLayerHidden, setPlotHidden, setStretches } from './chartDoc';
import { layerLabel } from './layerLabel';
import { allSevenDay, layerRequests, useLayerData } from './layerPoints';
import { Legend } from './Legend';
import { useCrosshairLegend } from './useCrosshairLegend';
import { useDocChart } from './useDocChart';
import { useAxisDecor } from './useAxisDecor';
import { useDrawingsView } from './useDrawingsView';
import { usePageScrollWheel } from './usePageScrollWheel';
import { usePercentileBand } from './usePercentileBand';
import { requestKey, useSeriesData } from './useSeriesData';

// 初始窗口从 2018 起(往左拖还有更早的);模块常量 —— 每次渲染新建对象的话,对准 effect 会跟着依赖变化反复把视图拽回去
const FIT = { from: '2018-01-01' };

// 只读看一份 ChartDoc(固定面板的 regime tab):渲染与图表编辑器同一套(useDocChart / Legend / 分位带 / 画线),只是没有侧栏和编辑。
// 眼睛按钮、拖分隔条只改本页这份副本,不回写内置 doc、也不存档(刷新即复原)。
type Props = {
  doc: ChartDoc;
  interval: Interval;
  /** 初始窗口:缺省从 2018 起;期权页给 'common'(25Δ 是快照、今年才攒,从 2018 起它只剩右边一小条) */
  fit?: 'common' | { from: string };
  /** 图在可滚动的列表里(看板):滚轮滚页面,⌘ + 滚轮 / 捏合才缩放图 */
  pageScroll?: boolean;
};

export function DocChart({ doc: builtin, interval, fit = FIT, pageScroll = false }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState(builtin);

  const layers = doc.panes.flatMap((p) => p.layers);
  const sevenDay = allSevenDay(doc);
  const requests = layers.flatMap((l) => layerRequests(l, sevenDay));
  const { points, bars, isLoading, error, missingKeys, stale } = useSeriesData(requests, interval);
  const data = useLayerData(doc, points, interval, bars);
  const { chartRef, seriesRef } = useDocChart(containerRef, doc, data, {
    onStretches: (s) => setDoc((d) => setStretches(d, s)),
    interval,
    fit,
  });
  useAxisDecor(containerRef, chartRef, seriesRef, doc, data);
  useDrawingsView(chartRef, seriesRef, doc, data);
  const scrollHint = usePageScrollWheel(containerRef, pageScroll);
  const { hoverTime, layout } = useCrosshairLegend(containerRef, chartRef, doc);
  usePercentileBand(chartRef, doc, data);

  // 同一条序列(含计算)只报一次,名字取第一层的:期权页的现货、EMA、布林带是同一条现货
  const namesOf = (hit: Layer[]) =>
    hit
      .filter((l, i) => hit.findIndex((x) => x.series === l.series && x.calc?.series === l.calc?.series) === i)
      .map((l) => layerLabel(doc, l));
  // 一个图层可能有好几条请求(指标的序列参数),任一条命中就算这层
  const hitBy = (keys: string[]) => (l: Layer) => layerRequests(l, sevenDay).some((r) => keys.includes(requestKey(r)));
  // 源这次没拉到、服务端拿上一份顶上的:线照画,但要说明不是最新
  const staleNames = namesOf(layers.filter(hitBy(stale)));
  // 缺数的也按图例名报(missing 是注册表名,与图例、上一条提示对不上)
  const missingNames = namesOf(layers.filter(hitBy(missingKeys)));
  const status = [
    isLoading ? '加载中…' : undefined,
    error ? `取数失败:${error.message}` : undefined,
    missingNames.length ? `暂不可用: ${missingNames.join(', ')}` : undefined,
    staleNames.length ? `源暂时拉不到,沿用上次数据: ${staleNames.join(', ')}` : undefined,
  ].filter((s) => s !== undefined);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="absolute inset-0" />
      <Legend
        doc={doc}
        interval={interval}
        data={data}
        hoverTime={hoverTime}
        layout={layout}
        onHidden={(ids, hidden) => setDoc((d) => ids.reduce((acc, id) => setLayerHidden(acc, id, hidden), d))}
        onPlotHidden={(id, key, hidden) => setDoc((d) => setPlotHidden(d, id, key, hidden))}
      />
      {/* 放在价格轴与时间轴交汇的右下角小方格里(lw-charts 那里不画东西),同编辑器收起侧栏的按钮。
          带过去的是当前看到的这份(眼睛按钮的显隐、拖过的格高都在),改的是副本 */}
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => openInEditor(doc)}
        className="absolute right-1 bottom-0 z-10 text-neutral-500 hover:text-neutral-200"
        title="在编辑器中打开(复制一份过去改,这里不受影响)"
      >
        <SquarePen />
      </Button>
      {scrollHint && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 flex -translate-y-1/2 justify-center">
          <span className="rounded border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-200 shadow-md">
            按住 ⌘ 滚动,或双指捏合,来缩放图表
          </span>
        </div>
      )}
      {status.length > 0 && (
        <div className="pointer-events-none absolute right-16 top-1 z-10 flex flex-col items-end gap-0.5 text-xs">
          <span className="rounded bg-neutral-950/80 px-2 py-0.5 text-amber-400">{status.join(' · ')}</span>
        </div>
      )}
    </div>
  );
}
