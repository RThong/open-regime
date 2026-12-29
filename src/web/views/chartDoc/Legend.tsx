import type { ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { InfoTip } from '../../components/InfoTip';
import { drawnKind } from './registry';
import { CandleSwatch } from './CandleSwatch';
import type { Interval } from '../../hooks/interval';
import { shiftBusinessDays } from '../../chart/analysis';
import { isMarkLayer, onItsScale, SCALE_MODES, scaleMode, type ChartDoc, type Layer, type Pane } from './chartDoc';
import { changeStats, type Bar, type LinePoint } from '../../chart/core';
import { SIGNED_DOWN, SIGNED_UP } from '../../chart/palette';
import { layerLabel, layerUnit, shiftText } from './layerLabel';
import { allSevenDay, positiveScale, layerMarks, plotId, plotsOf, type LayerData } from './layerPoints';
import { percentileRank } from '../../../shared/calc/stats';
import { asOfPoint, type LegendLayout } from './useCrosshairLegend';

/** 数值按量级定小数位:BTC 这种五位数不带小数,利率 / 波动率 / 相关性留两位。 */
export function fmtValue(v: number | undefined): string {
  if (v === undefined) return '—';
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : 2;

  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// 成交量按 K / M / B 缩写、留两位(同 TradingView 图例里的 592.41K)
const VOLUME_FMT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

/** 配了分位的线:当前读数在分位窗口里的排名(0~100);没配分位、没数据为 undefined */
function pctlRank(l: Layer, pts: LinePoint[] | undefined, value: number | undefined): number | undefined {
  if (!l.percentile || !pts || value === undefined) return undefined;
  const window = layerMarks(l, pts).window;
  const rank = window ? percentileRank(window, value) : Number.NaN;

  return Number.isNaN(rank) ? undefined : rank;
}

/** 十字线当日(无十字线时为最新)的那根 K 线,规则同 asOfPoint */
function asOfBar(bars: Bar[] | undefined, time: string | null): Bar | undefined {
  if (!bars?.length) return undefined;
  return time === null ? bars.at(-1) : bars.findLast((b) => b.time <= time);
}

/** 相对前一个点的涨跌:「+0.12 (+0.53%)」;前值为 0 时只给差值(同旧固定面板) */
function fmtChange({ delta, pct }: { delta: number; pct: number | null }): string {
  const sign = (n: number) => (n >= 0 ? '+' : '');
  return `${sign(delta)}${fmtValue(delta)}${pct === null ? '' : ` (${sign(pct)}${pct.toFixed(2)}%)`}`;
}

/**
 * 没有十字线时图例顶上写的日期:显示中的线(竖线 / 背景色带这类标记图层除外)最后一个点里最晚的那天。
 * 平移过的线图上的日期是挪过的,还原成原始日期再比(右移的线不还原会拿到一个还没到的日子);隐藏的线不参与。
 * 不写「最新」:存成图片后看图的人不知道最新是哪天(负责人 2026-11-13 定;TV 图例不写日期,我们的图要能单独拿出去看)
 */
export function latestTime(doc: ChartDoc, data: Record<string, LayerData>): string | undefined {
  return visibleEnds(doc, data, 'last').reduce<string | undefined>(
    (max, t) => (max === undefined || t > max ? t : max),
    undefined,
  );
}

/** 同口径的最早日期(出图页判「截止日早于全部数据」用) */
export function earliestTime(doc: ChartDoc, data: Record<string, LayerData>): string | undefined {
  return visibleEnds(doc, data, 'first').reduce<string | undefined>(
    (min, t) => (min === undefined || t < min ? t : min),
    undefined,
  );
}

// 看得见的普通线(不含隐藏 / 标记图层)各自的首 / 末日期,平移过的换回原日期
function visibleEnds(doc: ChartDoc, data: Record<string, LayerData>, end: 'first' | 'last'): string[] {
  return doc.panes
    .flatMap((p) => p.layers)
    .filter((l) => !isMarkLayer(l) && !l.hidden)
    .flatMap((l) => {
      const pts = data[l.id]?.display;
      const t = end === 'first' ? pts?.[0]?.time : pts?.at(-1)?.time;
      if (!t) return [];
      return [l.shift ? shiftBusinessDays(t, -l.shift) : t];
    });
}

type Props = {
  doc: ChartDoc;
  /** 页头周期:只有日线才标原始日期(周 / 月线聚合后只剩周期键,反推出来的不是真实来源日) */
  interval: Interval;
  data: Record<string, LayerData>;
  hoverTime: string | null;
  layout: LegendLayout;
  /** 一次可改多条:标注行的眼睛按钮整组显隐,编辑器里只记一步撤销 */
  onHidden: (layerIds: string[], hidden: boolean) => void;
  /** 单独藏 / 显示指标的一样(背景类 plot 在图例里能切,见 IndicatorRow) */
  onPlotHidden: (layerId: string, key: string, hidden: boolean) => void;
};

// 每格左上角一列:该格各图层的名称 + 十字线当日(无十字线时为最新)的值,顶上写这一天的日期。不挡鼠标。
// 换算过的线读原始值(换算值只是为了叠图);平移过的线附上这个点的原始日期,免得把挪过的日子当真。
// 显隐按钮同 TradingView:悬停这一行才出现。隐藏的线收进下面一块紧凑小字(名字 + 读数,点一下显示):
// 曲线走势那类一格挂十几二十条期限的,一条一行会比图还高。只有行本身接鼠标,块的其余部分照旧不挡十字线。
// 标记图层(竖线、背景色带、箭头)不逐条列:同 TV 画线不进图例,读法写在格子 ⓘ 里;整格合成一行「标注」,只管整组显隐。
export function Legend({ doc, interval, data, hoverTime, layout, onHidden, onPlotHidden }: Props) {
  const row = { doc, interval, data, hoverTime, onHidden, onPlotHidden };
  return (
    <>
      {doc.panes.map((pane, i) => {
        const marks = pane.layers.filter(isMarkLayer);
        const lines = pane.layers.filter((l) => !isMarkLayer(l));
        const shown = lines.filter((l) => !l.hidden);
        const hidden = lines.filter((l) => l.hidden);
        // 读法说明属于格子(ChartDoc 的 pane.desc),不另占一行,只挂一处:第一条显示中的线 → 标注行 → 隐藏块
        const info = pane.desc && <InfoTip text={pane.desc} className="-ml-0.5 h-3 w-3 text-[8px]" />;
        const infoAt = shown.length > 0 ? 'shown' : marks.length > 0 ? 'marks' : 'hidden';
        return (
          <div
            key={pane.id}
            className="pointer-events-none absolute z-10 flex max-w-xl flex-col items-start overflow-hidden gap-px text-xs"
            // 宽度不超出绘图区(窄屏时不压到价格轴 / 侧栏):放不下时线名截断、读数照常显示
            style={{
              top: (layout.tops[i] ?? 0) + 4,
              left: layout.left + 8,
              ...(layout.width > 0 && { maxWidth: Math.min(MAX_WIDTH, layout.width - 16) }),
            }}
          >
            {/* 第 1 格顶上放十字线日期,没有十字线时是数据最后一天 */}
            {i === 0 && (
              <span className={`${ROW_BG} text-neutral-500`}>{hoverTime ?? latestTime(doc, data) ?? '最新'}</span>
            )}
            {shown.map((l, j) => (
              <LayerRow key={l.id} layer={l} pane={pane} info={j === 0 ? info : undefined} {...row} />
            ))}
            {marks.length > 0 && (
              <MarksRow marks={marks} info={infoAt === 'marks' ? info : undefined} onHidden={onHidden} />
            )}
            {hidden.length > 0 && (
              <span
                className={`${ROW_BG} pointer-events-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]`}
              >
                {infoAt === 'hidden' && info}
                <EyeOff className="size-3 text-neutral-600" />
                {hidden.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => onHidden([l.id], false)}
                    title="显示"
                    className="whitespace-nowrap text-neutral-500 hover:text-neutral-200"
                  >
                    {layerLabel(doc, l)}
                    {!l.indicator && (
                      <span className="ml-1 tabular-nums">
                        {fmtValue(asOfPoint(data[l.id]?.display, hoverTime)?.value)}
                      </span>
                    )}
                  </button>
                ))}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

// 同 Tailwind max-w-xl:宽屏时图例也不铺太开
const MAX_WIDTH = 576;

// 底色只垫在每行文字后面、宽度贴字(同 TradingView 默认:演示页读像素,行内约 50% 底色,行外 K 线原色),
// 不再整块铺一层 —— 一格线多时整块会盖住大片图
const ROW_BG = 'max-w-full rounded-sm bg-neutral-950/50 px-1';

/** 线名:放不下就截断成「…」,悬停看全名(读数、涨跌不截);至少留 3 个字宽,不至于整个名字缩没了只剩读数 */
function NameText({ text }: { text: string }) {
  return (
    <span className="min-w-[3em] truncate text-neutral-400" title={text}>
      {text}
    </span>
  );
}

type RowProps = Omit<Props, 'layout'> & { layer: Layer; pane: Pane; info: ReactNode };

/** 一格的标记图层合成一行:全藏时名字变暗、点名字整组显示;否则悬停出眼睛,整组隐藏(编辑器里单藏了几条的也一并藏) */
function MarksRow({ marks, info, onHidden }: { marks: Layer[]; info: ReactNode; onHidden: Props['onHidden'] }) {
  const ids = marks.map((l) => l.id);
  const allHidden = marks.every((l) => l.hidden);

  return (
    <span className={`${ROW_BG} group pointer-events-auto flex items-center gap-1.5 whitespace-nowrap`}>
      {allHidden ? (
        <button
          type="button"
          onClick={() => onHidden(ids, false)}
          title="显示"
          className="flex items-center gap-1 text-neutral-500 hover:text-neutral-200"
        >
          <EyeOff className="size-3" />
          标注
        </button>
      ) : (
        <span className="text-neutral-400">标注</span>
      )}
      {info}
      {!allHidden && <HideButton onClick={() => onHidden(ids, true)} />}
    </span>
  );
}

function LayerRow(props: RowProps) {
  return props.layer.indicator ? <IndicatorRow {...props} /> : <SeriesRow {...props} />;
}

/** 指标:一个指标一行,各条子线的读数按自己的颜色排开(EMA 5 652 · 20 640 …) */
function IndicatorRow({ doc, data, hoverTime, onHidden, onPlotHidden, layer: l, pane, info }: RowProps) {
  const plots = plotsOf(l, allSevenDay(doc));
  const off = new Set(l.indicator?.hiddenPlots ?? []);
  return (
    <span className={`${ROW_BG} group pointer-events-auto flex min-w-0 items-center gap-1.5 whitespace-nowrap`}>
      {/* 色块取第一样没单独藏的(藏了 MACD 柱,色块不再是柱的紫色) */}
      <span
        className="h-0.5 w-3 rounded"
        style={{ background: (plots.find((p) => !off.has(p.key)) ?? plots[0])?.color }}
      />
      <NameText text={layerLabel(doc, l, { withShift: false })} />
      <LayerTags pane={pane} layer={l} data={data} />
      {info}
      {plots
        .filter((p) => !p.classes && p.kind !== 'markers' && !off.has(p.key))
        .map((p) => {
          const v = asOfPoint(data[plotId(l, p)]?.display, hoverTime)?.value;
          // 没数(如周线下的 365 年线)不占位
          return v === undefined ? null : (
            <span key={p.key} className="tabular-nums" style={{ color: p.color }}>
              {p.title} {p.kind === 'volume' ? VOLUME_FMT.format(v) : fmtValue(v)}
            </span>
          );
        })}
      {/* 背景和箭头(攻防的快线 / 慢线,轮动阶段的分型 / 当时 / 最终…)没有读数:给个名字,点一下单独显隐(固定面板没有图层卡片,只能在这里切) */}
      {plots
        .filter((p) => p.classes || p.kind === 'markers')
        .map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => onPlotHidden(l.id, p.key, !off.has(p.key))}
            title={off.has(p.key) ? `显示${p.title}` : `隐藏${p.title}`}
            className={off.has(p.key) ? 'text-neutral-600 line-through' : 'text-neutral-400 hover:text-neutral-200'}
          >
            {p.title}
          </button>
        ))}
      <HideButton onClick={() => onHidden([l.id], true)} />
    </span>
  );
}

// 带边框的小标签:比 TradingView 角落里一个高亮的 log 按钮显眼,做成固定面板后一眼看得出这条线被改过刻度 / 时间
const TAG = 'rounded-sm border border-neutral-600 px-1 text-[10px] leading-4 text-neutral-300';

/**
 * 线名后的状态标签:倒轴、坐标模式(对数 / 百分比 / 起点 100,按实际生效算 —— 轴上有 ≤0 的值时开了也按普通坐标画,不标)、平移几个交易日
 * (平移原本写在线名括号里,图例改用标签、线名不再带它,别处照旧)。
 * 倒轴 2026-12-30 起也标(负责人改定,原先同 TradingView 不标)。屏幕图例与导出图片共用
 */
function layerTags(pane: Pane, l: Layer, data: Record<string, LayerData>): { text: string; title: string }[] {
  // 成交量、标记图层、只有箭头 / 背景的指标(轮动阶段)都画在自己的隐形轴上,文档里记的那根轴怎么改都影响不到它
  const onScale = onItsScale(l) && (!l.indicator || plotsOf(l, false).some((p) => !p.classes && p.kind !== 'markers'));
  const scale = onScale ? pane.scales.find((sc) => sc.id === l.scale) : undefined;
  const mode = scaleMode(scale);
  const modeOn = mode !== 'normal' && positiveScale(pane, l.scale, data);
  const shift = l.shift ?? 0;

  return [
    ...(scale?.invert ? [{ text: '倒轴', title: '倒轴:这根轴上下颠倒,线往上走 = 数值变小' }] : []),
    ...(modeOn ? [{ text: SCALE_MODES[mode].label, title: SCALE_MODES[mode].desc }] : []),
    ...(shift !== 0
      ? [
          {
            text: shiftText(shift),
            title: `整条线往${shift > 0 ? '右(后)' : '左(前)'}挪了 ${Math.abs(shift)} 个交易日(看领先关系用):图上的位置不是它真实的日期`,
          },
        ]
      : []),
  ];
}

function LayerTags({ pane, layer: l, data }: Pick<RowProps, 'pane' | 'layer' | 'data'>) {
  return (
    <>
      {layerTags(pane, l, data).map((t) => (
        <span key={t.text} className={TAG} title={t.title}>
          {t.text}
        </span>
      ))}
    </>
  );
}

/** 导出图片里一格的图例:只有名字(说明哪条线是什么),不带读数 */
export type SnapshotLegendItem = { label: string; swatch: string | 'candle'; tags: string[] };

/**
 * 导出图片用的图例:每格一行,显示中的线各给色块、名字、标签。读数是某一天的快照,图片拿出去看意义不大,
 * 一条一行又占高度(负责人 2026-11-13 定;TV 的截图照屏幕图例原样带读数,这里有意不同)
 */
export function snapshotLegend(doc: ChartDoc, data: Record<string, LayerData>): SnapshotLegendItem[][] {
  const sevenDay = allSevenDay(doc);

  return doc.panes.map((pane) =>
    pane.layers
      .filter((l) => !l.hidden)
      .map((l) => ({
        label: layerLabel(doc, l, { withShift: false }),
        swatch: drawnKind(l) === 'candle' ? 'candle' : (plotsOf(l, sevenDay)[0]?.color ?? l.color),
        tags: layerTags(pane, l, data).map((t) => t.text),
      })),
  );
}

/** 用透明度藏而不是 invisible:invisible 的按钮 Tab 不到 */
function HideButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="隐藏"
      className="text-neutral-400 opacity-0 hover:text-neutral-100 group-hover:opacity-100 focus-visible:opacity-100"
    >
      <Eye className="size-3.5" />
    </button>
  );
}

/** 显示中的一条序列:名称、读数(蜡烛给开高低收)、涨跌、分位排名、平移原日期、显隐按钮 */
function SeriesRow({ doc, interval, data, hoverTime, onHidden, layer: l, pane, info }: RowProps) {
  const pts = data[l.id]?.display;
  const pt = asOfPoint(pts, hoverTime);
  const shift = l.shift ?? 0;
  // 写了 title 的(固定面板的格子)名字里已带单位,不再追加
  const unit = l.title === undefined ? layerUnit(l) : undefined;
  const rank = pctlRank(l, pts, pt?.value);
  // 蜡烛给开高低收;涨跌比的是前一个点(周 / 月线就是上一期),涨绿跌红,同旧固定面板与 TradingView
  const bar = drawnKind(l) === 'candle' ? asOfBar(data[l.id]?.bars, hoverTime) : undefined;
  const change = pt && pts ? changeStats(pt.value, pts[pts.indexOf(pt) - 1]?.value) : null;
  const tone = change && change.delta !== 0 ? (change.delta > 0 ? SIGNED_UP : SIGNED_DOWN) : undefined;
  const num = (v: number) => <span style={{ color: tone }}>{fmtValue(v)}</span>;

  return (
    <span className={`${ROW_BG} group pointer-events-auto flex min-w-0 items-center gap-1.5 whitespace-nowrap`}>
      {drawnKind(l) === 'candle' ? (
        <CandleSwatch className="h-2.5 w-3" />
      ) : (
        <span className="h-0.5 w-3 rounded" style={{ background: l.color }} />
      )}
      <NameText text={layerLabel(doc, l, { withShift: false })} />
      <LayerTags pane={pane} layer={l} data={data} />
      {info}
      {bar ? (
        <span className="tabular-nums text-neutral-400">
          O {num(bar.open)} H {num(bar.high)} L {num(bar.low)} C {num(bar.close)}
        </span>
      ) : (
        <span className="tabular-nums text-neutral-100">{fmtValue(pt?.value)}</span>
      )}
      {unit && <span className="text-neutral-600">{unit}</span>}
      {change && (
        <span className="tabular-nums" style={{ color: tone }}>
          {fmtChange(change)}
        </span>
      )}
      {rank !== undefined && <span className="tabular-nums text-neutral-500">P{rank}</span>}
      {shift !== 0 && pt && interval === '1D' && (
        <span className="text-neutral-600">原 {shiftBusinessDays(pt.time, -shift)}</span>
      )}
      <HideButton onClick={() => onHidden([l.id], true)} />
    </span>
  );
}
