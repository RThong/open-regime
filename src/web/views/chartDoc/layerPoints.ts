// 从「文档 + 取到的序列数据」算出每个图层最终要画的点(平移后的序列)。渲染层与图例只认这里的结果,不再自己拼。
import { useMemo } from 'react';
import { aggregate, aggregateMax, aggregateSum, isWeekend, type Bar, type LinePoint } from '../../chart/core';
import type { Interval } from '../../hooks/interval';
import { earliestIso } from '../../../shared/calc/isoDate';
import { shiftBusinessDays } from '../../chart/analysis';
import { type BandPoint, levelBand, percentileMarks } from '../../chart/percentileMarks';
import { INDICATORS, inputsOf, seriesInputs, type PlotPoint, type PlotSpec } from '../../../shared/indicators';
import { volumeColor } from '../../chart/palette';
import { isMarkLayer, type ChartDoc, type Layer, type Pane, type RefLine } from './chartDoc';
import { drawnKind, seriesDef } from './registry';
import { requestKey, type SeriesRequest } from './useSeriesData';

export type LayerData = {
  /** 画在图上的点(蜡烛图层是收盘:图例、分位、对准横轴都读它);成交量柱的点带 color(按同图蜡烛涨跌) */
  display: (LinePoint & { color?: string })[];
  /** 蜡烛图层的 K 线 */
  bars?: Bar[];
};

const EMPTY: LinePoint[] = [];

// ── 指标图层:展开成普通子线(id = 图层 id#样名)。渲染层只画展开后的,改色 / 换轴 / 显隐的对账全部复用;
// 图例按原图层分组(一个指标一行)。子线不进 JSON,只在内存里
export function plotId(l: Layer, p: PlotSpec): string {
  return `${l.id}#${p.key}`;
}

/** 背景类 plot 按类拆出的 0/1 子线:id = 图层 id#样名:类别下标(':' 只出现在这种子线上,见 isClassPlotId) */
export function classPlotId(l: Layer, p: PlotSpec, k: number): string {
  return `${plotId(l, p)}:${k}`;
}

/**
 * 类别子线(值是 0/1 标志,不是读数:不进图例读数、不挡对数轴)。只看最后一个 # 之后的「样名:下标」:
 * parseChartDoc 允许图层 id 自带冒号(如 l:1),它的普通子线 l:1#hist 不能被认成类别子线
 */
export function isClassPlotId(id: string): boolean {
  const hash = id.lastIndexOf('#');
  return hash >= 0 && id.slice(hash + 1).includes(':');
}

/** 渲染用文档里的指标子线(id 带 #;用户的图层 id 由 nextId 生成,不含 #) */
export function isPlotLayer(l: Layer): boolean {
  return l.id.includes('#');
}

/** 成交量指标的柱子(挂自己的隐形轴、只占底部一条、压在线下面) */
export function isVolumePlot(l: Layer): boolean {
  return isPlotLayer(l) && l.render?.kind === 'volume';
}

/**
 * 指标画哪几样(与数据无关)。sevenDay = 整张图都是 7×24(见 allSevenDay):这时 EMA 默认那组才带 365 年线 ——
 * 混了工作日序列的图会去掉 BTC 的周末,365 根就成了约 1.45 年、不是年线了(用户定:混合图不自动带)
 */
export function plotsOf(l: Layer, sevenDay: boolean): PlotSpec[] {
  if (!l.indicator) return [];
  const { id, inputs } = l.indicator;
  return INDICATORS[id].plots(inputsOf(id, inputs, sevenDay));
}

// 子线 → 它的 plot 定义(线宽、价签等画法),展开时登记;子线对象随展开结果缓存,同一份文档拿到的是同一批
const specOfPlot = new WeakMap<Layer, PlotSpec>();
/** 指标子线的 plot 定义;不是子线(用户图层、未展开的指标图层)为 undefined */
export function plotSpecOf(l: Layer): PlotSpec | undefined {
  return specOfPlot.get(l);
}

function expandLayer(l: Layer, sevenDay: boolean): Layer[] {
  if (!l.indicator) return [l];
  const plots = plotsOf(l, sevenDay);
  const off = new Set(l.indicator.hiddenPlots ?? []);
  // 分界线(RSI 30/50/70)属于整个指标(同 Pine hline):挂的那条被单独藏了,就转挂到第一条可见的线上,不跟着一起没
  const levels = plots.find((p) => p.refLines && off.has(p.key))?.refLines;
  const levelHost = levels && plots.find((p) => p.kind === 'line' && !p.classes && !off.has(p.key))?.key;
  const refLinesOf = (p: PlotSpec) => (p.key === levelHost ? levels : off.has(p.key) ? undefined : p.refLines);

  return plots.flatMap((p): Layer[] => {
    const hidden = (l.hidden || off.has(p.key)) && { hidden: true as const };
    const subs: Layer[] = p.classes
      ? // 背景按类拆成几条 0/1 子线,复用现有 background 画法(一层一个颜色)
        p.classes.map((c, k) => ({
          id: classPlotId(l, p, k),
          series: l.series,
          scale: l.scale,
          color: c.color,
          title: c.title,
          render: { kind: 'background', opacity: c.opacity, ...(p.strip && { strip: true as const }) },
          ...hidden,
        }))
      : [
          {
            id: plotId(l, p),
            series: l.series,
            // 成交量柱挂自己的隐形轴(id 同子线 id,不和别的线共轴):只占格子底部一条,见 useDocChart 的 VOLUME_STRIP
            scale: p.kind === 'volume' ? plotId(l, p) : l.scale,
            color: p.color,
            title: p.title,
            ...(p.kind === 'markers'
              ? { render: { kind: 'markers' as const, shape: p.shape ?? 'up', ...(p.text && { text: p.text }) } }
              : p.kind !== 'line' && { render: { kind: p.kind } }),
            ...(refLinesOf(p) && { refLines: refLinesOf(p) }),
            ...hidden,
          },
        ];
    subs.forEach((s) => {
      specOfPlot.set(s, p);
    });
    return subs;
  });
}

// 同一份文档展开一次:渲染层的 effect 按引用判断文档变没变,每次新展开一份会让它们白跑
const expanded = new WeakMap<ChartDoc, ChartDoc>();
/** 渲染用的文档:指标图层换成它的各条子线,其余原样 */
export function expandIndicators(doc: ChartDoc): ChartDoc {
  const hit = expanded.get(doc);
  if (hit) return hit;

  const out = doc.panes.some((p) => p.layers.some((l) => l.indicator))
    ? {
        ...doc,
        panes: doc.panes.map((p) => ({ ...p, layers: p.layers.flatMap((l) => expandLayer(l, allSevenDay(doc))) })),
      }
    : doc;
  expanded.set(doc, out);
  return out;
}

// 指标结果按「源序列的点 × 指标签名」缓存:同一条现货上同时有 EMA 和布林带(期权页就是)各存各的,
// 切眼睛、改色时不重算、子线不重灌。有序列参数的(攻防)另要那几条输入的数组也没变才算命中
// 按 K 线算的(成交量)按 K 线数组缓存
type Computed = { extras: LinePoint[][]; out: PlotPoint[][] };
const computed = new WeakMap<LinePoint[] | Bar[], Map<string, Computed>>();
function indicatorPoints(
  l: Layer,
  pts: LinePoint[],
  bars: Bar[],
  daily: boolean,
  sevenDay: boolean,
  series: Record<string, LinePoint[]>,
): PlotPoint[][] {
  const { id, inputs } = l.indicator!;
  const def = INDICATORS[id];
  const input = 'fromBars' in def ? bars : pts;
  const sig = JSON.stringify([id, inputs, sevenDay, daily]);
  const extras = Object.values(series);
  const bySig = computed.get(input) ?? new Map<string, Computed>();
  computed.set(input, bySig);
  const hit = bySig.get(sig);
  if (hit && hit.extras.length === extras.length && hit.extras.every((e, i) => e === extras[i])) return hit.out;

  const out =
    'fromBars' in def
      ? def.fromBars(bars)
      : def.compute(pts, inputsOf(id, inputs, sevenDay), {
          daily,
          // 年线自动带上 = 7×24 且没自定义周期(见 inputsOf)
          autoYear: sevenDay && inputs?.periods === undefined,
          series,
        });
  bySig.set(sig, { extras, out });
  return out;
}
// 取不到 K 线时给同一个空数组:渲染层按引用判断要不要重灌,每次新建 [] 会让蜡烛图层随每次文档改动 setData([])
const EMPTY_BARS: Bar[] = [];

// 标记图层裁剪的结果按「原数组 + 起点」缓存:文档每改一次(改色、拖分隔条)都会重算 computeLayerData,
// 不缓存的话 filter 每次给新数组,渲染层按引用判断「数据变了」,标记图层整段重灌
const clipped = new WeakMap<LinePoint[], { from: string; out: LinePoint[] }>();
function clipFrom(pts: LinePoint[], from: string | undefined): LinePoint[] {
  if (!from || !pts.length || pts[0].time >= from) return pts;
  const hit = clipped.get(pts);
  if (hit?.from === from) return hit.out;

  const out = pts.filter((p) => p.time >= from);
  clipped.set(pts, { from, out });
  return out;
}

// 标记图层按周期取最大值的结果,按「日线原数组 + 周期」缓存(理由同 clipFrom)
const maxed = new WeakMap<LinePoint[], { interval: Interval; out: LinePoint[] }>();
function periodMax(pts: LinePoint[], interval: Interval): LinePoint[] {
  const hit = maxed.get(pts);
  if (hit?.interval === interval) return hit.out;

  const out = aggregateMax(pts, interval);
  maxed.set(pts, { interval, out });
  return out;
}

// 成交量柱日线:整张图混了工作日序列时去掉周末,否则周末格让工作日的线留空档(同 allSevenDay 的理由)
const weekdayed = new WeakMap<LinePoint[], LinePoint[]>();
function weekdaysOnly(pts: LinePoint[], sevenDay: boolean): LinePoint[] {
  if (sevenDay) return pts;
  const hit = weekdayed.get(pts);
  if (hit) return hit;

  const out = pts.filter((p) => !isWeekend(p.time));
  weekdayed.set(pts, out);
  return out;
}

// 成交量柱按周期求和的结果,缓存理由同上
const summed = new WeakMap<LinePoint[], { interval: Interval; out: LinePoint[] }>();
function periodSum(pts: LinePoint[], interval: Interval): LinePoint[] {
  const hit = summed.get(pts);
  if (hit?.interval === interval) return hit.out;

  const out = aggregateSum(pts, interval);
  summed.set(pts, { interval, out });
  return out;
}

// 固定日线指标的线在周 / 月线取每期最后一天,结果按「日线数组 + 周期」缓存(理由同 clipFrom)
const lastOfPeriod = new WeakMap<LinePoint[], { interval: Interval; out: LinePoint[] }>();
function periodLast(pts: LinePoint[], interval: Interval): LinePoint[] {
  const hit = lastOfPeriod.get(pts);
  if (hit?.interval === interval) return hit.out;

  const out = aggregate(pts, interval);
  lastOfPeriod.set(pts, { interval, out });
  return out;
}

// 类别 plot 拆成第 k 类的 0/1 点,按「类别点数组 + k」缓存(理由同 clipFrom)
const flagged = new WeakMap<LinePoint[], Map<number, LinePoint[]>>();
function classFlags(pts: LinePoint[], k: number): LinePoint[] {
  const byK = flagged.get(pts) ?? new Map<number, LinePoint[]>();
  flagged.set(pts, byK);
  const hit = byK.get(k);
  if (hit) return hit;

  const out = pts.map((p) => ({ time: p.time, value: p.value === k ? 1 : 0 }));
  byK.set(k, out);
  return out;
}

/**
 * 整张图的线(含计算图层的第二条腿、指标的序列参数,声明了 legsOffAxis 的除外)都是 7×24 序列(BTC、GPU 租赁价这类周末也有数的):取数时保留周末。
 * 混了工作日序列才去周末 —— 共用一条时间轴,周末点会让工作日序列在周六日留空档;全是 7×24 时去掉反而丢了真实读数
 * (周 / 月线也会从周日收盘变成周五收盘)。只认注册表静态标的 weekends;Yahoo 任意代码要拿到数据才知道,不算
 */
export function allSevenDay(doc: ChartDoc): boolean {
  const ids = doc.panes.flatMap((p) =>
    p.layers.flatMap((l) => [
      l.series,
      ...(l.calc ? [l.calc.series] : []),
      ...(l.indicator && !INDICATORS[l.indicator.id].legsOffAxis
        ? seriesInputs(l.indicator.id, l.indicator.inputs).map(([, s]) => s)
        : []),
    ]),
  );
  return ids.length > 0 && ids.every((id) => seriesDef(id)?.weekends);
}

/** 固定在日线上算的指标(见 shared/indicators 的 timeframe):源线和序列参数都取不聚合的日线 */
function dailyIndicator(l: Layer): boolean {
  return !!l.indicator && INDICATORS[l.indicator.id].timeframe === 'D';
}

/**
 * 图层的取数请求。标记图层(竖线、背景)取不聚合的日线,自己按周期处理(见 computeLayerData):
 * 默认聚合取每期最后一天,周 / 月线下会漏掉期中出现过的事件。
 * sevenDay:整张图都是 7×24(见 allSevenDay),保留周末。同一张图的所有请求要传同一个值,点按请求键对回图层
 */
export function layerRequest(l: Layer, sevenDay = false) {
  return {
    series: l.series,
    ...(l.calc && { calc: l.calc }),
    shift: l.shift ?? 0,
    // 标记图层、成交量柱取不聚合的日线,自己按周期处理(取最大 / 求和),默认的「取每期最后一天」对它们不对;
    // 固定日线的指标也取日线,算完再按周期取(见 computeLayerData)
    ...((isMarkLayer(l) || drawnKind(l) === 'volume' || dailyIndicator(l)) && { daily: true as const }),
    // 蜡烛图层多要一份 K 线(按 drawnKind:写了 candle 却画不了的按折线取);按 K 线算的指标(成交量)也要
    ...((drawnKind(l) === 'candle' || (l.indicator && 'fromBars' in INDICATORS[l.indicator.id])) && {
      bars: true as const,
    }),
    // 成交量柱总要周末:周 / 月求和缺了周末两天会少算(日线下再按整张图的口径去掉,见 computeLayerData)
    ...((sevenDay || drawnKind(l) === 'volume') && { weekends: true as const }),
  };
}

/** 指标的序列参数各要一条请求:跟源线同平移、同日线口径(按参数名排,和 ctx.series 对得上) */
function inputRequests(l: Layer, sevenDay: boolean): [string, SeriesRequest][] {
  if (!l.indicator) return [];

  return seriesInputs(l.indicator.id, l.indicator.inputs).map(([k, series]) => [
    k,
    {
      series,
      shift: l.shift ?? 0,
      ...(dailyIndicator(l) && { daily: true as const }),
      ...(sevenDay && { weekends: true as const }),
    },
  ]);
}

/** 一个图层的全部取数请求:自己那条 + 指标的序列参数(取数方发请求、报缺数都按这个) */
export function layerRequests(l: Layer, sevenDay = false): SeriesRequest[] {
  return [layerRequest(l, sevenDay), ...inputRequests(l, sevenDay).map(([, r]) => r)];
}

/**
 * 一格的箭头挂在哪条 series 上(lw 的 series markers 跟着它的 K 线 / 点走):优先蜡烛,其次第一条普通线,
 * 再不行才挂指标子线(只有指标的格子)。不挂成交量柱:它在隐形轴上只占底部一条,箭头会挤到格子底部
 */
export function markerHost(layers: Layer[]): Layer | undefined {
  const drawable = layers.filter((l) => !isMarkLayer(l) && drawnKind(l) !== 'volume');
  return drawable.find((l) => drawnKind(l) === 'candle') ?? drawable.find((l) => !isPlotLayer(l)) ?? drawable[0];
}

/** 指标一样(非背景类)在当前周期下画的点:箭头按期取最大(同标记图层:这一期里出现过就标上),固定日线的线按期取末值 */
export function plotDisplay(p: PlotSpec, pts: LinePoint[], interval: Interval, tfDaily: boolean): LinePoint[] {
  if (p.kind === 'markers') return periodMax(pts, interval);
  return tfDaily ? periodLast(pts, interval) : pts;
}

export function computeLayerData(
  doc: ChartDoc,
  points: Record<string, LinePoint[]>,
  interval: Interval,
  bars: Record<string, Bar[]> = {},
): Record<string, LayerData> {
  const sevenDay = allSevenDay(doc);
  const raw = (l: Layer) => points[requestKey(layerRequest(l, sevenDay))] ?? EMPTY;
  // 标记图层(竖线、色带)裁到本格线最早的起点:比线早开始的话,时间轴会给那段只有竖线的日子留位置,把线挤到一边;
  // 按格算不按整张图:别格的长历史线不该让短历史那格在没数据的地方也画满竖线(同旧固定面板)
  const paneStart = (p: Pane) => {
    const starts = p.layers
      .filter((l) => !isMarkLayer(l))
      .flatMap((l) =>
        raw(l)
          .slice(0, 1)
          .map((pt) => pt.time),
      );
    return starts.length ? earliestIso(starts) : undefined;
  };

  // 事件竖线按周期取最大值 =「这一期里出现过就标上」。背景色带只在日线画:状态(如错月)比周还细,
  // 按期标的话错月这种每月都有一段的状态在月线下整格染满、周线下过半的周都标上,读不出东西(2026-11-07 用户定)
  const display = (l: Layer, from: string | undefined) => {
    if (drawnKind(l) === 'volume')
      return tint(interval === '1D' ? weekdaysOnly(raw(l), sevenDay) : periodSum(raw(l), interval));
    // 固定日线的指标取的是日线(见 layerRequest),图层本身这一项也按期取末值:和子线、别的线的周期键对齐
    // (图例顶上的日期按各项末点比)
    if (!isMarkLayer(l)) return dailyIndicator(l) ? periodLast(raw(l), interval) : raw(l);
    if (drawnKind(l) === 'background' && interval !== '1D') return EMPTY;
    return clipFrom(periodMax(raw(l), interval), from);
  };
  const layerBars = (l: Layer) => bars[requestKey(layerRequest(l, sevenDay))] ?? EMPTY_BARS;
  const candle = (l: Layer) => (drawnKind(l) === 'candle' ? { bars: layerBars(l) } : {});

  // 成交量柱按同一张图里第一条蜡烛的涨跌上色(同 TradingView:收 ≥ 开为涨);周 / 月线下 K 线与量都按同一套周期键聚合,日期对得上。
  // 图里没有蜡烛、或那天没有 K 线 → 不带 color,用图层颜色(见 useDocChart 的成交量柱选项)
  const firstCandle = doc.panes.flatMap((p) => p.layers).find((l) => drawnKind(l) === 'candle');
  const candleBars = firstCandle ? (bars[requestKey(layerRequest(firstCandle, sevenDay))] ?? EMPTY_BARS) : EMPTY_BARS;
  const upByTime = new Map(candleBars.map((b) => [b.time, b.close >= b.open]));
  const tint = (pts: LinePoint[]) =>
    upByTime.size
      ? pts.map((p) => {
          const up = upByTime.get(p.time);
          return up === undefined ? p : { ...p, color: volumeColor(up) };
        })
      : pts;

  // 指标图层:源序列的点照给(图例取不到子线时兜底),每条子线另给一份算好的点。
  // 固定日线的:按日线算,线在周 / 月线取每期最后一天;背景(类别子线)同普通背景图层,只在日线画
  const plotData = (l: Layer) => {
    const tfDaily = dailyIndicator(l);
    const series = Object.fromEntries(inputRequests(l, sevenDay).map(([k, r]) => [k, points[requestKey(r)] ?? EMPTY]));
    const out = indicatorPoints(l, raw(l), layerBars(l), tfDaily || interval === '1D', sevenDay, series);

    return plotsOf(l, sevenDay).flatMap((p, i) => {
      const pts = out[i] ?? EMPTY;
      if (p.classes)
        return p.classes.map(
          (_, k) => [classPlotId(l, p, k), { display: interval === '1D' ? classFlags(pts, k) : EMPTY }] as const,
        );
      return [[plotId(l, p), { display: plotDisplay(p, pts, interval, tfDaily) }] as const];
    });
  };

  return Object.fromEntries(
    doc.panes.flatMap((p) => {
      const from = paneStart(p);
      return p.layers.flatMap((l) => [
        [l.id, { display: display(l, from), ...candle(l) }] as const,
        ...(l.indicator ? plotData(l) : []),
      ]);
    }),
  );
}

/** 文档或数据变了才重算。 */
export function useLayerData(
  doc: ChartDoc,
  points: Record<string, LinePoint[]>,
  interval: Interval,
  bars: Record<string, Bar[]>,
): Record<string, LayerData> {
  return useMemo(() => computeLayerData(doc, points, interval, bars), [doc, points, interval, bars]);
}

/**
 * 这根轴能不能用对数 / 百分比 / 起点 100 坐标:挂在上面的图层(画出来的值)全都大于 0,且轴的下限框不把范围撑到 ≤0。
 * 还没数据的图层不算阻碍;隐藏的也不算 —— 除非它是被叠加的 A,那条照样撑轴(见 useDocChart)。
 */
export function positiveScale(pane: Pane, scaleId: string, data: Record<string, LayerData>): boolean {
  const expand = pane.scales.find((sc) => sc.id === scaleId)?.expandVisibleTo;
  if (expand && expand[0] <= 0) return false;

  const fitTargets = new Set(pane.layers.flatMap((l) => (l.fit ? [l.fit.target] : [])));
  // 指标图层画的是子线:看子线算出来的值(MACD 柱、穿 0 序列上的 RSI 有 ≤0 的值),不看源序列。
  // 渲染层传的是展开后的格(子线自带数据),编辑器侧栏传的是原格,两边结论要一致
  const values = (l: Layer) =>
    l.indicator
      ? Object.entries(data).flatMap(([id, d]) => (id.startsWith(`${l.id}#`) && !isClassPlotId(id) ? d.display : []))
      : (data[l.id]?.display ?? []);
  // 标记图层挂自己的隐形轴,不在这根轴上
  return pane.layers
    .filter((l) => l.scale === scaleId && !isMarkLayer(l) && (!l.hidden || fitTargets.has(l.id)))
    .every((l) => values(l).every((p) => p.value > 0));
}

/** 一个图层要画的水平线和背景带;window = 算分位用的那段值(图例的分位排名徽标也按它排),没配分位为 null */
export type LayerMarks = { lines: RefLine[]; band: BandPoint[] | null; window: number[] | null };

// 同一图层对象 + 同一份点只算一次:价位线和背景带两处都要它;文档改了别处(改色、拖分隔条)时没动的图层对象不变,直接复用
const marksCache = new WeakMap<Layer, { pts: LinePoint[]; marks: LayerMarks }>();

/**
 * 图层的水平线(基线、参考线、分位 P5 / P95)与分位背景带。分位规则(参考线优先、riskTail 定染色)在 chart/percentileMarks,
 * 这里定口径(编辑器与固定面板同一套):
 * - 阈值按画在图上的点算(周 / 月线是聚合点),同 TradingView 指标默认跟随图表周期
 * - since 比的是平移前的日期(画在图上的日期已按 shift 挪过)
 * - 符号柱恒有一条 0 线(同固定面板)
 */
export function layerMarks(layer: Layer, pts: LinePoint[]): LayerMarks {
  const hit = marksCache.get(layer);
  if (hit?.pts === pts) return hit.marks;

  const marks = computeMarks(layer, pts);
  marksCache.set(layer, { pts, marks });
  return marks;
}

function computeMarks(layer: Layer, pts: LinePoint[]): LayerMarks {
  const render = layer.render;
  const baseline = render?.kind === 'signed' ? 0 : render?.kind === 'line' ? render.baseline : undefined;
  const base: RefLine[] = baseline !== undefined ? [{ price: baseline, title: String(baseline) }] : [];
  const pctl = layer.percentile;
  if (!pctl) {
    const refLines = layer.refLines ?? [];
    return { lines: [...base, ...refLines], band: levelBand(refLines, pts), window: null };
  }

  const since = pctl.since;
  const shift = layer.shift ?? 0;
  // 平移过的图层按平移前的日期比 since(同一个点在算阈值和染色两处口径一致)
  const inWindow = since ? (time: string) => (shift ? shiftBusinessDays(time, -shift) : time) >= since : undefined;
  const window = (inWindow ? pts.filter((p) => inWindow(p.time)) : pts).map((p) => p.value);
  const marks = percentileMarks(window, pts, { riskTail: pctl.riskTail, refLines: layer.refLines, inWindow });

  return { lines: [...base, ...(marks?.lines ?? layer.refLines ?? [])], band: marks?.band ?? null, window };
}
