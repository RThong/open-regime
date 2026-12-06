// 图表编辑器的状态模型:整张图 = 一份带版本号的 JSON(图 → 格 → 纵轴 → 图层)。
// 这份结构是标准 —— 以后旧图表往它上面映射,不是它迁就旧代码。图层只存序列 id,不存数据。
// 本文件全是纯函数:编辑操作返回新文档,并经 normalize 保证不变式。
import {
  INDICATORS,
  inputsOf,
  isInputValue,
  type IndicatorId,
  type InputSpec,
  type Inputs,
  type InputValue,
} from '../../../shared/indicators';
import { LINE_DASH, type LineDash } from '../../chart/drawings';
import { withAlpha } from '../../chart/palette';
import { canVolume } from './registry';
import type { RuleLevel } from '../../../shared/alertRules';

export type ScaleSide = 'right' | 'left' | 'overlay';

export type Scale = {
  /** 'right' / 'left' 是保留 id(lw-charts 内置轴);独立轴用生成的 s1、s2… */
  id: string;
  side: ScaleSide;
  /** 倒轴(上下颠倒)。是轴的属性:挂在这根轴上的图层一起倒 */
  invert?: true;
  /**
   * 独立轴显示刻度(同原图的第 3、4 根纵轴):画在右轴外侧,按 scales 里的顺序往右排。只对独立轴有意义;
   * 左右轴本来就有刻度。画法见 views/chartDoc/useAxisDecor
   */
  show?: true;
  /**
   * 坐标模式三选一(都不写 = 普通,同 TradingView 价格轴右键的 Regular / Percent / Indexed to 100 / Logarithmic):
   * 对数 / 百分比(可视区第一个点 = 0%)/ 起点 = 100(可视区第一个点 = 100)。
   * 轴上有 ≤0 的值时渲染层按普通坐标画:对数取不了;百分比要拿第一个点当分母,≤0 时数字爆掉或方向画反
   */
  log?: true;
  percent?: true;
  indexed?: true;
  /**
   * 自动缩放的上限框 [lo, hi]:轴最多显示到这么宽,一个尖刺不至于把日常波动压扁。只夹轴不改数据;
   * 挂在轴上而不是图层上:同轴的线要一起夹,只夹一条的话别的线照样把轴撑开
   */
  clampVisibleTo?: [number, number];
  /** 自动缩放的下限框 [lo, hi]:轴至少显示这么宽,数据没走到参考线附近时线也在画面里。[0, 0] = 轴要包含 0 */
  expandVisibleTo?: [number, number];
};

/**
 * 叠到 target 上:基准段 [start, end](画面日期)里按日线求出的 target ≈ alpha + beta × 本图层,r = 按水平的相关。
 * 本图层挂自己的轴、按原值画,渲染层每帧按这个比例把它的轴范围对齐 target 的轴(见 useFitSync)。
 * 比例点按钮时算好存下来,不在渲染时重算:页头切到周 / 月线后聚合点变少,重算会让比例漂移甚至算不出来。
 */
export type Fit = { target: string; start: string; end: string; alpha: number; beta: number; r: number };

/**
 * 画法。缺省 = 普通折线。baseline:会穿零的序列画一条基线;step:低频序列画阶梯(两次发布之间值不变)。
 * signed:符号柱(正绿负红、0 基线),看正负和大小的量(净持仓、期限结构)。
 * events:事件竖线,序列里每个日期画一根满高细柱,值不画(发布日、决议日);挂自己的隐形轴,图层的 scale 不起作用。
 *   opacity(0~1,缺省不透明):竖线压在线上面,满色太抢眼;颜色仍只写 #rrggbb(取色器只认这个),透明度单列。
 * background:背景色带,序列是 0 / 1 标记,值为 1 的日子整格高染图层颜色(淡色,压在线下面);同样挂自己的隐形轴。
 *   opacity(0~1,缺省 0.14):同一种颜色要分深浅时用(攻防的已确认 / 末段待定);strip:只染格子底部一条细带
 *   (同一格里叠第二套标记,如攻防的快线,不和整格高的背景混在一起)
 * candle:蜡烛(涨绿跌红,图层颜色不起作用),只有注册表标了 ohlc 的序列能用;图例 / 分位 / 参考线照旧按收盘
 * markers:箭头标记(lw 的 series markers,只有带箭杆的箭头、没有实心三角),挂在同格第一条非标记图层(价格线 / 蜡烛)上,序列里每个日期一个;值不画。
 *   shape:up = 画在 K 线下方朝上的箭头,down = 上方朝下的箭头;text:按值(转成字符串)查标记旁的文字,查不到不写字
 * volume:成交量柱(图层颜色的单色柱、0 起),周 / 月线**按期求和**而不是取最后一天 —— 只给成交量这类流量用
 */
export type LayerRender =
  | { kind: 'line'; baseline?: number; step?: true }
  | { kind: 'signed' }
  | { kind: 'events'; opacity?: number }
  | { kind: 'background'; opacity?: number; strip?: true }
  | { kind: 'candle' }
  | { kind: 'volume' }
  | { kind: 'markers'; shape: 'up' | 'down'; text?: Record<string, string> };
/** 有绝对含义的阈值线(如「临界 4」),跟随图层所在的纵轴 */
export type RefLine = RuleLevel;

// 固定常态带的上下两条参考线(基本面锚,替代自指的 P5/P95;出带 = 告警,不是确诊)。同 TradingView 的两条 hline。
// 定义在报警规则表(固定面板的阈值都从规则表来),这里转出给编辑器 / 测试用
export { normalBand } from '../../../shared/alertRules';

/** 按图层自身历史算 P5 / P95 参考线;riskTail = 哪一端是风险(背景染红 / 绿);since = 只用这天起的数据算分位 */
export type PercentileBand = { riskTail?: 'low' | 'high'; since?: string };

/**
 * 计算图层:本图层画的不是 series 本身,而是「series 运算 calc.series」(A − B 价差、A ÷ B 比值)。
 * 两条按日期对齐后现算(同频取同一天、异频锚低频那条、fill 取并集,见 web/chart/analysis 的 combineSeries;
 * 取数入口是 views/chartDoc/useSeriesData 的 calcPoints),注册表里不必为每个组合另登一条。
 */
export type CalcOp = '-' | '/';
/** fill:两条日期取并集、各自沿用最近值(跨市场利差用,一边休市时那边确实没变);缺省按频率自动对齐 */
export type Calc = { op: CalcOp; series: string; fill?: true };

/**
 * 指标:本图层画的不是 series 本身,而是对它算的指标(EMA 一组、布林带、MACD、RSI、攻防;计算见 shared/indicators)。
 * 同 TradingView 布局里的指标实例:只存 id + 参数,不存代码、不存算出来的数。
 * inputs 只存改过的参数(按指标的 schema 校验);hiddenPlots = 单独藏起来的几样(plot key)。
 * 第二版前周期存在 indicator.periods,载入时并进 inputs.periods(见 withInputs)
 */
export type Indicator = { id: IndicatorId; inputs?: Inputs; hiddenPlots?: string[] };

/** 画线的锚点:日期 + 所属图层那条序列的数值。不存第几根 K 线:换周 / 月线下标就变了,线会跑位 */
export type DrawingPoint = { time: string; value: number };
/**
 * 手画的线(同 TradingView 的绘图对象,属于这张图、挂在画它的那条图层上,纵坐标是那条序列的单位)。
 * 射线 = 从 a 出发、穿过 b、沿 a→b 方向无限延伸(b 在左边就往左);水平射线 = 从 a 往右的水平线。
 * 平行通道 = 底边 a→b + 一条穿过 c、和底边平行的线(在屏幕上平行,对数轴下也是两条平行直线)。
 * 文字 = 左上角锚在 a 的一段文字(可多行),box = 加框。
 * 标注气泡 = 指针尖 a + 以 b 为中心的文字框(同 TradingView Callout 的两点顺序),指针根部在框中心、收窄到 a,露出框边的那截是指针。
 * 矩形 = 对角两点 a、b 围成的框(时间段 × 价格区间);extend = 向右延伸到图的右缘(同 TradingView 矩形的 Extend right)。
 * 回归通道 = a、b 两个日期之间这条序列的直线回归 ± 2 倍残差标准差(同 TradingView Regression Trend);
 * 只用 a、b 的日期,数值不用(画的时候按所挂那条序列现算;终点在已有 K 线上时之后的新数据不进区间、通道不变,
 * 终点在右边空白区时新数据落进区间才跟着变);存成点是为了和两点线共用画法 / 拖动。
 * extend = 按拟合出的斜率把三条线延长到图的右缘,拟合区间不变(同 TradingView Regression Trend 的 Extend lines)。
 * log = 对数拟合:对 ln(值) 回归,斜率是固定增长率、上下轨是中线乘除同一个比例(TradingView 没有;长窗口看复利增长用)。
 * 竖线默认延伸到所有格(同 TradingView 竖线的 Extend);paneOnly = 只画所属图层那一格。
 * 各种画线都可带样式 color / dash(见 DrawingStyle)。
 * locked = 锁定(同 TradingView 的 Lock):能选中、能改样式,但拖不动、不能单条删;「删除全部」时另问要不要连它一起删
 */
export type Drawing = DrawingStyle & { locked?: true } & (
    | { id: string; kind: 'trend'; a: DrawingPoint; b: DrawingPoint }
    | { id: string; kind: 'ray'; a: DrawingPoint; b: DrawingPoint }
    | { id: string; kind: 'hline'; value: number }
    | { id: string; kind: 'hray'; a: DrawingPoint }
    | { id: string; kind: 'channel'; a: DrawingPoint; b: DrawingPoint; c: DrawingPoint }
    | { id: string; kind: 'text'; a: DrawingPoint; text: string; box?: true }
    | { id: string; kind: 'callout'; a: DrawingPoint; b: DrawingPoint; text: string }
    | { id: string; kind: 'rect'; a: DrawingPoint; b: DrawingPoint; extend?: true }
    | { id: string; kind: 'regression'; a: DrawingPoint; b: DrawingPoint; extend?: true; log?: true }
    | { id: string; kind: 'vline'; time: string; paneOnly?: true }
  );

/**
 * 画线样式(选中后浮条里改,同 TradingView 浮动工具栏的线色 / 线型);不设 = 默认黄色实线。
 * 文字 / 气泡的 color 管字和边框,没有线型
 */
export type DrawingStyle = { color?: string; dash?: LineDash };

export type Layer = {
  id: string;
  /** 引用同一格 scales 里的某个 id */
  scale: string;
  color: string;
  /** 注册表 id(计算图层里是被减数 / 被除数 A) */
  series: string;
  calc?: Calc;
  /** 平移的交易日数,> 0 往后(右)挪 —— 看它是不是领先别的线 */
  shift?: number;
  fit?: Fit;
  /** 图例名;缺省用注册表里的名称 */
  title?: string;
  /** 隐藏:不画线、不撑纵轴,图例里照给读数(同 TradingView 图例行的眼睛) */
  hidden?: true;
  render?: LayerRender;
  refLines?: RefLine[];
  percentile?: PercentileBand;
  indicator?: Indicator;
  drawings?: Drawing[];
};

export type Pane = {
  id: string;
  /** 高度比例(lw-charts stretch factor) */
  stretch: number;
  scales: Scale[];
  layers: Layer[];
  /** 读法说明(悬停 ⓘ 显示) */
  desc?: string;
};

/** 价格轴上下留白(占格高的百分数)。同 TradingView 的 Margins:整张图所有值轴共用一个值 */
export type Margins = { top: number; bottom: number };
/**
 * 默认上 20% / 下 8%。上限 25 同 TradingView(官方演示页实测;TV 默认上 10% / 下 8%)。
 * 上面比 TV 多留:图例(日期 + 每条线一行)盖在图表左上角,一般高度的图里占 15~20%,只留 10% 时线会钻到图例底下
 * (2026-11-19 负责人定)
 */
export const DEFAULT_MARGINS: Margins = { top: 20, bottom: 8 };
export const MAX_MARGIN = 25;

/**
 * 横轴可视区(YYYY-MM-DD,from < to)。打开 / 导入 / 出图时跳到这段(同 TradingView「Go to › Custom range」)。
 * to 缺省 = 到最新(有新数据时跟着往右走,不停在保存那天)。
 * 图表编辑 tab 里缩放归用户、不写回(用户定 2026-11-23,TradingView 也不把缩放位置存进图里);
 * 看板里的图在文件里写了 range 就按它开(用户定 2026-11-29:打开时要回到编辑时看的那段)
 */
export type ViewRange = { from: string; to?: string };

/** title:整张图的标题(导出图片时写在顶上);没有就不写这个字段。margins:等于默认就不写。range:没有 = 对准各线共同时段 */
export type ChartDoc = { v: 1; title?: string; margins?: Margins; range?: ViewRange; panes: Pane[] };

/** 图层挂轴的选择:内置左右轴、新开一根独立轴,或挂到本格已有的某根独立轴。 */
export type ScaleChoice = 'right' | 'left' | 'newOverlay' | { overlay: string };

/** 图层移到哪一格:已有格的 id,或新开一格(追加到最下面)。 */
export type PaneTarget = string | 'new';

export const EMPTY_DOC: ChartDoc = { v: 1, panes: [] };

/** 平移上限(交易日),约 14 年 */
export const MAX_SHIFT = 3650;

const MAIN_STRETCH = 2;
const SUB_STRETCH = 1;

const BUILTIN: Record<'right' | 'left', Scale> = {
  right: { id: 'right', side: 'right' },
  left: { id: 'left', side: 'left' },
};

/** 文档里用掉的全部 id(格、轴、图层、画线) */
function docIds(doc: ChartDoc): string[] {
  return doc.panes.flatMap((p) => [
    p.id,
    ...p.scales.map((s) => s.id),
    ...p.layers.flatMap((l) => [l.id, ...(l.drawings ?? []).map((d) => d.id)]),
  ]);
}

/** 某前缀下的下一个 id:取全文档同前缀的现存最大序号 + 1。纯函数、确定性;代价是删掉的恰好是最大号时该号会被复用。 */
export function nextId(doc: ChartDoc, prefix: 'p' | 'l' | 's' | 'd'): string {
  const max = docIds(doc)
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter(Number.isInteger)
    .reduce((m, n) => Math.max(m, n), 0);

  return `${prefix}${max + 1}`;
}

/**
 * 叠加关系失效时去掉 fit:目标没了 / 目标自己也叠在别人上 / 两者不在同一格(底色、对齐都按同格算)/
 * B 的轴上还挂着别的线(含 A:同一根轴上「按 A 的范围反推 B 的范围」会自己追自己,纵轴每帧乱跳)。
 */
function pruneRefs(doc: ChartDoc): ChartDoc {
  const layers = new Map(doc.panes.flatMap((p) => p.layers.map((l) => [l.id, l] as const)));
  const paneOf = new Map(doc.panes.flatMap((p) => p.layers.map((l) => [l.id, p] as const)));
  const fitOk = (l: Layer) => {
    if (!l.fit) return true;
    const target = layers.get(l.fit.target);
    const pane = paneOf.get(l.id)!;
    return (
      !!target &&
      target.id !== l.id &&
      !target.fit &&
      paneOf.get(target.id) === pane &&
      pane.layers.every((o) => o.id === l.id || o.scale !== l.scale)
    );
  };

  return detachFit(doc, new Set([...layers.values()].filter((l) => !fitOk(l)).map((l) => l.id)));
}

/**
 * 去掉这些图层的 fit。叠加时挂的那根轴只有它自己就原样留着(轴、倒轴、格都不动,只是不再跟 A 的范围同步);
 * 和别的线共轴(pruneRefs 收拾的异常情况)才改挂本格一根新独立轴,免得原值把那根轴撑歪。
 */
function detachFit(doc: ChartDoc, ids: ReadonlySet<string>): ChartDoc {
  if (ids.size === 0) return doc;

  const shared = (p: Pane, l: Layer) => p.layers.some((o) => o.id !== l.id && o.scale === l.scale);
  const moving = doc.panes.flatMap((p) => p.layers.filter((l) => ids.has(l.id) && shared(p, l)).map((l) => l.id));
  const base = Number(nextId(doc, 's').slice(1));
  const scaleOf = (id: string) => `s${base + moving.indexOf(id)}`;

  return {
    ...doc,
    panes: doc.panes.map((p) => {
      const hit = p.layers.filter((l) => ids.has(l.id));
      if (hit.length === 0) return p;
      return {
        ...p,
        scales: [
          ...p.scales,
          ...hit.filter((l) => moving.includes(l.id)).map((l) => ({ id: scaleOf(l.id), side: 'overlay' as const })),
        ],
        layers: p.layers.map((l) => {
          if (!ids.has(l.id)) return l;
          const { fit: _drop, ...rest } = l;
          return moving.includes(l.id) ? { ...rest, scale: scaleOf(l.id) } : rest;
        }),
      };
    }),
  };
}

/**
 * 不变式:没有图层的格删掉;没人引用的轴删掉;图层引用的轴一定在本格存在(缺了按内置轴补,
 * 引用了不存在的独立轴则退回右轴);图层间引用失效的收拾掉(见 pruneRefs)。每个编辑操作的出口都过一遍。
 */
export function normalize(doc: ChartDoc): ChartDoc {
  // 先把引用了不存在的独立轴的图层退回右轴,再查叠加关系:顺序反过来的话,退回右轴后和 A 共轴的叠加线
  // 会漏过 pruneRefs(手写 / 手改的 JSON 导入时会遇到;编辑操作不会留下引用缺失的轴)
  const fixedRefs: ChartDoc = {
    ...doc,
    panes: doc.panes.map((p) => {
      const known = new Set(p.scales.map((s) => s.id));
      return {
        ...p,
        layers: p.layers.map((l) =>
          known.has(l.scale) || l.scale === 'right' || l.scale === 'left' ? l : { ...l, scale: 'right' },
        ),
      };
    }),
  };
  const panes = pruneRefs(fixedRefs)
    .panes.filter((p) => p.layers.length > 0)
    .map((p) => {
      const known = new Map(p.scales.map((s) => [s.id, s]));
      const { layers } = p;
      const used = new Set(layers.map((l) => l.scale));
      // 保留原顺序,再补上引用了但没声明的内置轴
      // 按 id 去重(moveLayer 带过来的内置轴可能与已有的重复),保留先出现的
      const declared = p.scales.filter((s, i) => used.has(s.id) && p.scales.findIndex((x) => x.id === s.id) === i);
      const missing = (['right', 'left'] as const)
        .filter((id) => used.has(id) && !known.has(id))
        .map((id) => BUILTIN[id]);

      return { ...p, layers, scales: [...declared, ...missing] };
    });

  return {
    v: 1,
    ...(doc.title ? { title: doc.title } : {}),
    ...(doc.margins ? { margins: doc.margins } : {}),
    ...(doc.range ? { range: doc.range } : {}),
    panes,
  };
}

function mapLayer(doc: ChartDoc, layerId: string, fn: (l: Layer, p: Pane) => Partial<Layer>): ChartDoc {
  return {
    ...doc,
    panes: doc.panes.map((p) => ({
      ...p,
      layers: p.layers.map((l) => (l.id === layerId ? { ...l, ...fn(l, p) } : l)),
    })),
  };
}

/** 改图层的一个可选字段(undefined = 删掉)。经 canonicalLayer 重建:字段顺序固定,值为 undefined 的字段不留 */
function setLayerField<K extends keyof Layer>(doc: ChartDoc, layerId: string, key: K, value: Layer[K]): ChartDoc {
  return {
    ...doc,
    panes: doc.panes.map((p) => ({
      ...p,
      layers: p.layers.map((l) => (l.id === layerId ? canonicalLayer({ ...l, [key]: value }) : l)),
    })),
  };
}

export function findLayer(doc: ChartDoc, layerId: string): { pane: Pane; layer: Layer } | undefined {
  const pane = doc.panes.find((p) => p.layers.some((l) => l.id === layerId));
  const layer = pane?.layers.find((l) => l.id === layerId);

  return pane && layer ? { pane, layer } : undefined;
}

/**
 * 这一格里被叠加的线(B)占着的轴。别的线不能再挂上去:B 的轴范围跟着 A 走,挂上去的线会被强行按 A 的比例缩放,
 * 叠加关系也会被 pruneRefs 解除 —— 加线 / 挪线 / 换轴碰到它都改开独立轴或不让换。
 */
export function fitScaleIds(p: Pane): Set<string> {
  return new Set(p.layers.filter((l) => l.fit).map((l) => l.scale));
}

/** 加一条图层:默认第 0 格、右轴(右轴被叠加的线占着就开独立轴)。空图时新建主格。 */
/** render:新图层的画法(事件序列加进来直接画竖线);缺省折线 */
export function addLayer(doc: ChartDoc, series: string, color: string, render?: LayerRender): ChartDoc {
  const [first, ...rest] = doc.panes;
  const overlay =
    first && fitScaleIds(first).has('right') ? { id: nextId(doc, 's'), side: 'overlay' as const } : undefined;
  const layer: Layer = {
    id: nextId(doc, 'l'),
    series,
    scale: overlay?.id ?? 'right',
    color,
    ...(render && { render }),
  };
  const panes = first
    ? [
        { ...first, scales: overlay ? [...first.scales, overlay] : first.scales, layers: [...first.layers, layer] },
        ...rest,
      ]
    : [{ id: nextId(doc, 'p'), stretch: MAIN_STRETCH, scales: [BUILTIN.right], layers: [layer] }, ...doc.panes];

  return normalize({ ...doc, panes });
}

/**
 * 给某条线加一个指标(同 TradingView 的「添加指标」):对同一条序列(含它的计算)算。
 * 叠加类(EMA、布林带)放在源线同一格、同一根轴,紧跟在源线后面;振荡类(MACD、RSI)在源线那格下方新开一格。
 * 之后能像普通图层一样挪格、换轴
 */
export function addIndicator(doc: ChartDoc, layerId: string, id: IndicatorId): ChartDoc {
  const src = findLayer(doc, layerId);
  if (!src || !canAddIndicator(src.layer, id) || hasIndicator(doc, src.layer, id)) return doc;

  const layer: Layer = {
    id: nextId(doc, 'l'),
    series: src.layer.series,
    ...(src.layer.calc && { calc: src.layer.calc }),
    // 跟着源线平移(同 TradingView,指标跟源线走;之后两层各改各的)
    ...(src.layer.shift && { shift: src.layer.shift }),
    scale: INDICATORS[id].place === 'overlay' ? src.layer.scale : 'right',
    color: src.layer.color,
    indicator: { id },
  };
  const at = doc.panes.indexOf(src.pane);
  const panes =
    INDICATORS[id].place === 'overlay'
      ? doc.panes.map((p) => {
          if (p !== src.pane) return p;
          const i = p.layers.indexOf(src.layer);
          return { ...p, layers: [...p.layers.slice(0, i + 1), layer, ...p.layers.slice(i + 1)] };
        })
      : [
          ...doc.panes.slice(0, at + 1),
          { id: nextId(doc, 'p'), stretch: SUB_STRETCH, scales: [BUILTIN.right], layers: [layer] },
          ...doc.panes.slice(at + 1),
        ];

  return normalize({ ...doc, panes });
}

/**
 * 能不能给这条线加这个指标:指标不再套指标、标记图层和成交量柱不加;成交量只给源里有量的(见 canVolume);叠加对比里被对齐的 B 腿独占一根轴(每帧按 A 的范围换算),
 * 叠加类指标挂上去会让 normalize 判叠加失效、悄悄拆掉 —— 振荡类新开一格不受影响
 */
export function canAddIndicator(l: Layer, id: IndicatorId): boolean {
  // 标记图层(竖线、色带)的值只是 0 / 1 标志,算均线没有意义;
  // 成交量柱周 / 月线按期求和,指标却按每期最后一天算,叠在一起差一个量级(2026-11-15 用户定:不让加)
  if (l.indicator || isMarkLayer(l) || l.render?.kind === 'volume') return false;
  if (id === 'volume' && !canVolume(l)) return false;
  return !(l.fit && INDICATORS[id].place === 'overlay');
}

/**
 * 这条线已经加过这个指标了(按源序列 + 计算 + 平移认,振荡类在别的格也算):不再加第二层。
 * 一条线每种指标只加一层:参数在那一层的「数据」页改
 */
export function hasIndicator(doc: ChartDoc, l: Layer, id: IndicatorId): boolean {
  return indicatorLayersOf(doc, l, id).length > 0;
}

function indicatorLayersOf(doc: ChartDoc, l: Layer, id: IndicatorId): Layer[] {
  const key = (x: Layer) => JSON.stringify([x.series, x.calc ?? null, x.shift ?? 0]);
  return doc.panes.flatMap((p) => p.layers.filter((o) => o.indicator?.id === id && key(o) === key(l)));
}

/** 去掉这条线的这个指标(指标页上再点一下已加的那项;旧存档里重复的几层一并去掉) */
export function removeIndicator(doc: ChartDoc, layerId: string, id: IndicatorId): ChartDoc {
  const src = findLayer(doc, layerId)?.layer;
  return src ? indicatorLayersOf(doc, src, id).reduce((d, l) => removeLayer(d, l.id), doc) : doc;
}

/**
 * 改一个参数:value = undefined 清掉回默认。不合 schema 的值不改文档(输入框会退回原值;数值越界由调用方先 clampInput)。
 * 其余参数和显隐原样保留。sevenDay = 整张图都是 7×24(layerPoints 的 allSevenDay,这里引不了,由调用方算):
 * EMA 缺省那组会自动带 365 年线,判「值没变」要和用户看到的那组比
 */
export function setIndicatorInput(
  doc: ChartDoc,
  layerId: string,
  key: string,
  value: InputValue | undefined,
  sevenDay = false,
): ChartDoc {
  const ind = findLayer(doc, layerId)?.layer.indicator;
  const spec: InputSpec | undefined = ind && INDICATORS[ind.id].inputs?.[key];
  if (!ind || !spec) return doc;
  if (value !== undefined && !(spec.kind === 'series' ? isSeriesId(value) : isInputValue(spec, value))) return doc;
  // 值没变不改文档:点进输入框没改就失焦也会提交,不拦的话缺省值被写成「改过」、撤销记录多一步空操作
  const shown = inputsOf(ind.id, ind.inputs, sevenDay)[key];
  if (value === undefined ? ind.inputs?.[key] === undefined : JSON.stringify(value) === JSON.stringify(shown))
    return doc;

  const rest = Object.entries(ind.inputs ?? {}).filter(([k]) => k !== key);
  const inputs: Inputs = Object.fromEntries(value === undefined ? rest : [...rest, [key, value]]);
  // 改了周期,单独藏着的那条可能已不在:清掉,不然加回来时默认就是藏的、勾选框里还看不见。
  // 这里不知道图是不是 7×24(EMA 会自动带 365 年线),两种都算在
  const keys = new Set(
    [false, true].flatMap((sevenDay) => INDICATORS[ind.id].plots(inputsOf(ind.id, inputs, sevenDay)).map((p) => p.key)),
  );
  const hiddenPlots = ind.hiddenPlots?.filter((k) => keys.has(k));

  return setLayerField(doc, layerId, 'indicator', { ...ind, inputs, hiddenPlots });
}

/** 单独藏 / 显示指标的一样(plot key);整个指标的显隐仍是图层的 hidden */
export function setPlotHidden(doc: ChartDoc, layerId: string, key: string, hidden: boolean): ChartDoc {
  const ind = findLayer(doc, layerId)?.layer.indicator;
  // 已经是这个状态:不改文档(不多一步撤销)
  if (!ind || (ind.hiddenPlots ?? []).includes(key) === hidden) return doc;

  const rest = (ind.hiddenPlots ?? []).filter((k) => k !== key);
  return setLayerField(doc, layerId, 'indicator', { ...ind, hiddenPlots: hidden ? [...rest, key] : rest });
}

export function removeLayer(doc: ChartDoc, layerId: string): ChartDoc {
  return normalize({
    ...doc,
    panes: doc.panes.map((p) => ({ ...p, layers: p.layers.filter((l) => l.id !== layerId) })),
  });
}

/** 拿掉某条序列的全部图层(下拉框取消勾选)。叠在它们上的线由 normalize 解除叠加(独占的轴原样留着,和别的线共轴才改挂独立轴,见 detachFit)。 */
export function removeSeries(doc: ChartDoc, series: string): ChartDoc {
  return normalize({
    ...doc,
    panes: doc.panes.map((p) => ({
      ...p,
      // 计算图层不算「这条序列」:搜索框取消勾选 A 时不该连带删掉 A − B,它在卡片上单独删
      layers: p.layers.filter((l) => l.series !== series || !!l.calc),
    })),
  });
}

/** 设 / 去掉计算(undefined = 还原成序列本身)。 */
export function setLayerCalc(doc: ChartDoc, layerId: string, calc: Calc | undefined): ChartDoc {
  const cur = findLayer(doc, layerId)?.layer;
  if (!cur || (cur.calc?.op === calc?.op && cur.calc?.series === calc?.series && cur.calc?.fill === calc?.fill))
    return doc;

  // 自定义图例名(title)是按改之前画的东西写的(「美债 10Y」加了「− 美债 1Y」就不对了),换了计算就去掉,
  // 图例回到按序列现拼的名字(seriesLabel:「美债 10Y − 美债 1Y」)。编辑器里没有改 title 的入口,留着只会对不上
  const untitled = cur.title === undefined ? doc : setLayerField(doc, layerId, 'title', undefined);
  // 计算图层是现算的一条值,没有 K 线:原来画成蜡烛的,改回折线(不留一个画不出来的画法在文档里)
  const next = setLayerField(untitled, layerId, 'calc', calc);
  return calc && cur.render?.kind === 'candle' ? setLayerField(next, layerId, 'render', undefined) : next;
}

/** 竖线实际画出来的颜色:写了透明度就叠上(编辑器着色、编辑器判断要不要重灌、固定面板转换三处共用) */
export function markColor(l: Layer): string {
  const opacity = l.render?.kind === 'events' ? l.render.opacity : undefined;
  return opacity === undefined ? l.color : withAlpha(l.color, opacity);
}

const MARK_KINDS = new Set<unknown>(['events', 'background', 'markers']);

/** 标记图层(事件竖线、背景色带、箭头标记):值不画、挂自己的隐形轴、不算「一条线」(编辑器与固定面板共用这个判断) */
export function isMarkLayer(l: Layer): boolean {
  return MARK_KINDS.has(l.render?.kind);
}

/**
 * 真画在它挂的那根轴上的图层(改这根轴的坐标 / 倒轴会影响到它):标记图层挂自己的隐形轴;
 * 成交量指标文档里记着源线的轴,实际画在自己的隐形轴上(只占底部一条)。都不算
 */
export function onItsScale(l: Layer): boolean {
  return !isMarkLayer(l) && l.indicator?.id !== 'volume';
}

/**
 * 渲染器里真会建出来的轴:有非竖线图层挂着的。竖线挂自己的隐形轴(ev-<图层 id>),它在文档里占的那根独立轴
 * lw-charts 里没有 —— 对它调 priceScale(id) 会抛错。内置左右轴 lw-charts 每格都有,调用方自己补
 */
export function liveScaleIds(pane: Pane): string[] {
  return [...new Set(pane.layers.filter((l) => !isMarkLayer(l)).map((l) => l.scale))];
}

/** 画法。undefined = 折线(删掉字段) */
export function setLayerRender(doc: ChartDoc, layerId: string, render: LayerRender | undefined): ChartDoc {
  const cur = findLayer(doc, layerId)?.layer;
  if (!cur || JSON.stringify(cur.render) === JSON.stringify(render)) return doc;

  return setLayerField(doc, layerId, 'render', render);
}

/** 显隐。显示 = 删掉字段 */
export function setLayerHidden(doc: ChartDoc, layerId: string, hidden: boolean): ChartDoc {
  const cur = findLayer(doc, layerId)?.layer;
  if (!cur || !!cur.hidden === hidden) return doc;

  return setLayerField(doc, layerId, 'hidden', hidden ? true : undefined);
}

/** 平移(交易日)。0 = 不平移,字段删掉;超过上限按上限截。 */
export function setLayerShift(doc: ChartDoc, layerId: string, shift: number): ChartDoc {
  const n = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, Math.round(shift) || 0));
  const cur = findLayer(doc, layerId)?.layer;
  if (!cur || (cur.shift ?? 0) === n) return doc;

  return setLayerField(doc, layerId, 'shift', n || undefined);
}

/** 按固定字段顺序重建一根轴(id、side、invert、坐标模式、clampVisibleTo、expandVisibleTo):先开哪个开关都一样,复制出去的 JSON 再导入文本原样不变。 */
function canonicalScale(sc: Scale): Scale {
  return {
    id: sc.id,
    side: sc.side,
    ...(sc.show ? { show: true as const } : {}),
    ...(sc.invert ? { invert: true as const } : {}),
    ...(sc.log ? { log: true as const } : {}),
    ...(sc.percent ? { percent: true as const } : {}),
    ...(sc.indexed ? { indexed: true as const } : {}),
    ...(sc.clampVisibleTo ? { clampVisibleTo: [sc.clampVisibleTo[0], sc.clampVisibleTo[1]] } : {}),
    ...(sc.expandVisibleTo ? { expandVisibleTo: [sc.expandVisibleTo[0], sc.expandVisibleTo[1]] } : {}),
  };
}

/** 改一根轴(作用于整根轴),改完按固定字段顺序重建。 */
function updateScale(doc: ChartDoc, paneId: string, scaleId: string, f: (sc: Scale) => Scale): ChartDoc {
  // 值没变就原样返回:点已勾着的选项不该多记一步撤销
  const cur = doc.panes.find((p) => p.id === paneId)?.scales.find((sc) => sc.id === scaleId);
  if (!cur || JSON.stringify(canonicalScale(f(cur))) === JSON.stringify(canonicalScale(cur))) return doc;

  return {
    ...doc,
    panes: doc.panes.map((p) =>
      p.id !== paneId ? p : { ...p, scales: p.scales.map((sc) => (sc.id === scaleId ? canonicalScale(f(sc)) : sc)) },
    ),
  };
}

/** 轴的叫法:左轴 / 右轴 / 独立轴 N(按本格独立轴的顺序编号;卡片挂轴下拉、右键菜单标题共用) */
export function scaleName(pane: Pane, scaleId: string): string {
  if (scaleId === 'right' || scaleId === 'left') return scaleId === 'right' ? '右轴' : '左轴';
  return `独立轴 ${pane.scales.filter((s) => s.side === 'overlay').findIndex((s) => s.id === scaleId) + 1}`;
}

/** 独立轴显示 / 不显示刻度 */
export function setScaleShow(doc: ChartDoc, paneId: string, scaleId: string, on: boolean) {
  return updateScale(doc, paneId, scaleId, ({ show: _old, ...rest }) =>
    on && rest.side === 'overlay' ? { ...rest, show: true } : rest,
  );
}

export function setScaleInvert(doc: ChartDoc, paneId: string, scaleId: string, on: boolean) {
  return updateScale(doc, paneId, scaleId, ({ invert: _old, ...rest }) => (on ? { ...rest, invert: true } : rest));
}

export type ScaleMode = 'normal' | 'log' | 'percent' | 'indexed';
const MODE_FLAGS = ['log', 'percent', 'indexed'] as const;

/** 坐标模式的名字与说明(编辑器的坐标切换、图例标签共用) */
export const SCALE_MODES: Record<ScaleMode, { label: string; desc: string }> = {
  normal: { label: '普通', desc: '普通坐标:纵轴就是原值' },
  percent: {
    label: '百分比',
    desc: '百分比坐标:屏幕最左边那个点 = 0%,纵轴读「此后涨跌了多少」,拖动图表基准跟着变(同 TradingView);适合比较几个标的的收益',
  },
  indexed: {
    label: '起点 100',
    desc: '起点 = 100:屏幕最左边那个点 = 100,其余按比例换算(同百分比,只是 +7% 写成 107)',
  },
  log: { label: '对数', desc: '对数坐标:等比例的涨跌画成等高,适合跨好几个数量级的线(BTC、长历史指数)' },
};

export function scaleMode(sc: Scale | undefined): ScaleMode {
  return MODE_FLAGS.find((f) => sc?.[f]) ?? 'normal';
}

/** 设坐标模式:对数 / 百分比 / 起点 100 三个字段互斥,先全清再设一个 */
export function setScaleMode(doc: ChartDoc, paneId: string, scaleId: string, mode: ScaleMode) {
  return updateScale(doc, paneId, scaleId, ({ log: _l, percent: _p, indexed: _i, ...rest }) =>
    mode === 'normal' ? rest : { ...rest, [mode]: true },
  );
}

/** 是否有别的图层按它换算(它是某条线的 fit.target)。 */
export function isFitTarget(doc: ChartDoc, layerId: string): boolean {
  return doc.panes.some((p) => p.layers.some((l) => l.fit?.target === layerId));
}

/**
 * 叠到 target 上:挪进 target 所在格,挂一根自己的轴 —— 优先 target 对面的内置轴(有刻度可读),
 * 两侧都被别的线占了才开独立轴(没刻度);反向时这根轴设成倒轴(invert 由调用方按比例符号算好)。
 */
export function applyLayerFit(doc: ChartDoc, layerId: string, fit: Fit, invert: boolean): ChartDoc {
  const self = findLayer(doc, layerId);
  const target = findLayer(doc, fit.target);
  if (!self || !target || layerId === fit.target) return doc;
  // 本图层已是别人的换算目标:再给它加 fit 会让 pruneRefs 静默去掉那条线的换算(「目标自己也在换算」不允许)
  if (isFitTarget(doc, layerId)) return doc;

  // 已在 A 的格(同一对换视口重新叠加)就不挪:同格 moveLayer 会把 B 排到末尾,冲掉用户调好的顺序
  const moved = self.pane.id === target.pane.id ? doc : moveLayer(doc, layerId, target.pane.id);
  const pane = moved.panes.find((p) => p.id === target.pane.id)!;
  const taken = new Set(pane.layers.filter((l) => l.id !== layerId).map((l) => l.scale));
  const sides = target.layer.scale === 'left' ? (['right', 'left'] as const) : (['left', 'right'] as const);
  const side = sides.find((id) => !taken.has(id));
  const overlay = side ? undefined : { id: nextId(moved, 's'), side: 'overlay' as const };
  const scaleId = side ?? overlay!.id;

  const withFit = normalize({
    ...moved,
    panes: moved.panes.map((p) =>
      p.id !== pane.id
        ? p
        : {
            ...p,
            scales: overlay ? [...p.scales, overlay] : p.scales,
            layers: p.layers.map((l) => (l.id === layerId ? canonicalLayer({ ...l, fit, scale: scaleId }) : l)),
          },
    ),
  });

  // B 的轴只能是普通坐标:B 轴范围按线性比例从 A 推出来(B 原来那根轴若开着对数 / 百分比,这里关掉)
  return setScaleMode(setScaleInvert(withFit, pane.id, scaleId, invert), pane.id, scaleId, 'normal');
}

/** 取消叠加:只去掉 fit,轴和格原样留着(见 detachFit)。 */
export function clearLayerFit(doc: ChartDoc, layerId: string): ChartDoc {
  const l = findLayer(doc, layerId)?.layer;
  return l?.fit ? normalize(detachFit(doc, new Set([layerId]))) : doc;
}

export function setLayerColor(doc: ChartDoc, layerId: string, color: string): ChartDoc {
  return mapLayer(doc, layerId, () => ({ color }));
}

/** 换轴。新开独立轴 = 在本格加一根 overlay;旧轴没人用了由 normalize 回收。 */
export function setLayerScale(doc: ChartDoc, layerId: string, choice: ScaleChoice): ChartDoc {
  const hit = findLayer(doc, layerId);
  if (!hit) return doc;

  const { scaleId, added } = resolveScale(doc, choice);
  if (fitScaleIds(hit.pane).has(scaleId)) return doc;
  const panes = doc.panes.map((p) =>
    p.id !== hit.pane.id
      ? p
      : {
          ...p,
          scales: added ? [...p.scales, added] : p.scales,
          layers: p.layers.map((l) => (l.id === layerId ? { ...l, scale: scaleId } : l)),
        },
  );

  return normalize({ ...doc, panes });
}

function resolveScale(doc: ChartDoc, choice: ScaleChoice): { scaleId: string; added?: Scale } {
  if (choice === 'right' || choice === 'left') return { scaleId: choice };
  if (choice === 'newOverlay') {
    const id = nextId(doc, 's');
    return { scaleId: id, added: { id, side: 'overlay' } };
  }
  return { scaleId: choice.overlay };
}

/**
 * 把图层移到某一格(before 给了就插到那条图层前面,否则追加到末尾;目标是本格 = 调顺序)。左右轴原样带过去;独立轴是源格私有的,在目标格新开一根
 * (同一根独立轴上的其它图层留在原格,不跟着走)。
 */
export function moveLayer(doc: ChartDoc, layerId: string, target: PaneTarget, before?: string): ChartDoc {
  const hit = findLayer(doc, layerId);
  if (!hit || before === layerId) return doc;
  if (hit.pane.id === target) return reorderInPane(doc, hit.pane, layerId, before);
  // 目标格不存在:原样返回,别把图层从源格摘掉却放不进任何格
  if (target !== 'new' && !doc.panes.some((p) => p.id === target)) return doc;

  const srcScale = hit.pane.scales.find((s) => s.id === hit.layer.scale);
  const targetPane = doc.panes.find((p) => p.id === target);
  // 独立轴是源格私有的,得新开;带过去的内置轴若在目标格被叠加的线占着,也改开独立轴
  const needOverlay = srcScale?.side === 'overlay' || (!!targetPane && fitScaleIds(targetPane).has(hit.layer.scale));
  const overlay = needOverlay ? { id: nextId(doc, 's'), side: 'overlay' as const } : undefined;
  const layer: Layer = { ...hit.layer, scale: overlay?.id ?? hit.layer.scale };
  const builtin = layer.scale === 'right' || layer.scale === 'left' ? BUILTIN[layer.scale] : undefined;
  const carried = [overlay ?? builtin].filter((s) => s !== undefined);

  // 源格只剩这一条线时,源格会被 normalize 删掉:拖到新格 = 整格换了位置,说明跟着走;
  // 拖进已有格 = 两格并成一格,只留目标格自己的(源格那段说明讲的是另一件事,带过去反而误导)
  const { desc } = hit.pane.layers.length === 1 ? hit.pane : {};
  const paneMeta = desc !== undefined ? { desc } : {};

  const withoutLayer = doc.panes.map((p) => ({ ...p, layers: p.layers.filter((l) => l.id !== layerId) }));
  const panes =
    target === 'new'
      ? [...withoutLayer, { id: nextId(doc, 'p'), stretch: SUB_STRETCH, scales: carried, layers: [layer], ...paneMeta }]
      : withoutLayer.map((p) =>
          p.id === target
            ? { ...p, scales: [...p.scales, ...carried], layers: insertBefore(p.layers, layer, before) }
            : p,
        );

  return normalize({ ...doc, panes });
}

/** 插到 before 那条图层前面;before 缺省或不在这一格 = 追加到末尾。 */
function insertBefore(layers: Layer[], layer: Layer, before?: string): Layer[] {
  const at = before === undefined ? -1 : layers.findIndex((l) => l.id === before);

  return at < 0 ? [...layers, layer] : [...layers.slice(0, at), layer, ...layers.slice(at)];
}

// 同格内调顺序:只影响谁画在上层、图例谁在前,不动轴。
function reorderInPane(doc: ChartDoc, pane: Pane, layerId: string, before?: string): ChartDoc {
  const layer = pane.layers.find((l) => l.id === layerId)!;
  const layers = insertBefore(
    pane.layers.filter((l) => l.id !== layerId),
    layer,
    before,
  );
  if (layers.every((l, i) => l === pane.layers[i])) return doc;

  return { ...doc, panes: doc.panes.map((p) => (p.id === pane.id ? { ...p, layers } : p)) };
}

/** 写回各格高度比例(分隔条拖完后从图表读回)。长度不符就不动,防止结构刚变时的过期读数。 */
export function setStretches(doc: ChartDoc, stretches: number[]): ChartDoc {
  if (stretches.length !== doc.panes.length) return doc;
  if (doc.panes.every((p, i) => p.stretch === stretches[i])) return doc;

  return { ...doc, panes: doc.panes.map((p, i) => ({ ...p, stretch: stretches[i] })) };
}

/** 全图的画线,带所属图层与所在格的下标(渲染与命中检测按格分) */
export function allDrawings(doc: ChartDoc): { drawing: Drawing; layer: Layer; paneIndex: number }[] {
  return doc.panes.flatMap((p, paneIndex) =>
    p.layers.flatMap((layer) => (layer.drawings ?? []).map((drawing) => ({ drawing, layer, paneIndex }))),
  );
}

/**
 * 画线可以挂的图层:看得见的普通线 / 柱 / 蜡烛 / 指标。竖线、色带挂隐形轴,没有能读的纵坐标;
 * 成交量画在底部一条的隐形轴上,挂上去的话画线按成交量的单位存值、按那一窄条换算位置(见 onItsScale)
 */
export function canOwnDrawings(l: Layer): boolean {
  return !l.hidden && onItsScale(l);
}

/**
 * 加一条画线到某条图层上(id 由调用方用 nextId(doc, 'd') 取好,画完要选中它)。
 * id 已被占用就不加:重复 id 过不了 parseChartDoc,存档下次整张载不回来
 */
export function addDrawing(doc: ChartDoc, layerId: string, drawing: Drawing): ChartDoc {
  const l = findLayer(doc, layerId)?.layer;
  // 不合法的画线(比如缩到极小时在数据两端外很远处点出公元前 / 万年后的日期)不写进去:存档下次校验不过整张图就丢了
  if (!l || !canOwnDrawings(l) || !isDrawing(drawing) || docIds(doc).includes(drawing.id)) return doc;

  return setLayerField(doc, layerId, 'drawings', [...(l.drawings ?? []), drawing]);
}

/** 所有图层的画线过一遍 fn;改完是空的就删掉字段 */
function mapDrawings(doc: ChartDoc, fn: (ds: Drawing[]) => Drawing[]): ChartDoc {
  return {
    ...doc,
    panes: doc.panes.map((p) => ({
      ...p,
      layers: p.layers.map((l) => {
        if (!l.drawings) return l;
        const next = fn(l.drawings);
        return canonicalLayer({ ...l, drawings: next.length ? next : undefined });
      }),
    })),
  };
}

/** 按 id 换掉一条画线(拖完写回;类型不同也照换,调用方保证同一条) */
export function updateDrawing(doc: ChartDoc, drawing: Drawing): ChartDoc {
  if (!isDrawing(drawing)) return doc;
  return mapDrawings(doc, (ds) => ds.map((d) => (d.id === drawing.id ? drawing : d)));
}

export function removeDrawing(doc: ChartDoc, id: string): ChartDoc {
  return mapDrawings(doc, (ds) => ds.filter((d) => d.id !== id));
}

/** 删除全部画线;keepLocked = 锁定的留下(同 TradingView 删除全部时问「保留锁定的」) */
export function clearDrawings(doc: ChartDoc, { keepLocked = false } = {}): ChartDoc {
  return mapDrawings(doc, (ds) => (keepLocked ? ds.filter((d) => d.locked) : []));
}

/** 改标题:去掉首尾空白,空了就删掉字段;没变返回原文档(不记撤销步) */
export function setDocTitle(doc: ChartDoc, title: string): ChartDoc {
  const t = title.trim();
  if (t === (doc.title ?? '')) return doc;
  const { title: _, ...rest } = doc;

  return t ? { ...rest, title: t } : rest;
}

/** 合法的留白:0 ~ MAX_MARGIN 的有限数 */
function isMargin(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_MARGIN;
}

/** 校验 + 规整:不合法、或等于默认都返回 undefined(不写字段) */
function canonicalMargins(m: unknown): Margins | undefined {
  if (!isObj(m) || !isMargin(m.top) || !isMargin(m.bottom)) return undefined;
  if (m.top === DEFAULT_MARGINS.top && m.bottom === DEFAULT_MARGINS.bottom) return undefined;

  return { top: m.top, bottom: m.bottom };
}

function canonicalRange(r: unknown): ViewRange | undefined {
  if (!isObj(r) || !isDate(r.from)) return undefined;
  if (r.to === undefined) return { from: r.from };
  if (!isDate(r.to) || r.from >= r.to) return undefined;

  return { from: r.from, to: r.to };
}

/** 改上下留白:取整、夹到 0 ~ MAX_MARGIN(同 TradingView);等于默认就删掉字段;没变返回原文档(不记撤销步) */
export function setDocMargins(doc: ChartDoc, m: Margins): ChartDoc {
  const clamp = (n: number) => Math.min(MAX_MARGIN, Math.max(0, Math.round(n)));
  const next = canonicalMargins({ top: clamp(m.top), bottom: clamp(m.bottom) });
  if (JSON.stringify(next) === JSON.stringify(doc.margins)) return doc;
  const { margins: _, ...rest } = doc;

  return next ? { ...rest, margins: next } : rest;
}

/** 文档里还没用到的第一个调色板颜色;全用过了就按图层数轮转。 */
export function nextColor(doc: ChartDoc, palette: readonly string[]): string {
  const used = new Set(doc.panes.flatMap((p) => p.layers.map((l) => l.color)));
  const count = doc.panes.reduce((n, p) => n + p.layers.length, 0);

  return palette.find((c) => !used.has(c)) ?? palette[count % palette.length];
}

// ── 校验:以后从 localStorage / URL 载入时走这里(项目没有 zod,手写守卫)──

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function isStr(x: unknown): x is string {
  return typeof x === 'string' && x.length > 0;
}

// 保留 id 与 side 必须一一对应:'right' / 'left' 只能是内置轴,其它 id 只能是独立轴。
// 否则 {id:'left', side:'overlay'} 这种会让图层挂着左轴、整图左轴却不开。
function isScale(x: unknown): x is Scale {
  return (
    isObj(x) &&
    isStr(x.id) &&
    (x.id === 'right' || x.id === 'left' ? x.side === x.id : x.side === 'overlay') &&
    (x.invert === undefined || x.invert === true) &&
    (x.show === undefined || (x.show === true && x.side === 'overlay')) &&
    MODE_FLAGS.every((f) => x[f] === undefined || x[f] === true) &&
    MODE_FLAGS.filter((f) => x[f]).length <= 1 &&
    (x.clampVisibleTo === undefined || isRange(x.clampVisibleTo, false)) &&
    (x.expandVisibleTo === undefined || isRange(x.expandVisibleTo, true))
  );
}

// 下限框允许 lo = hi:[0, 0] = 「轴要包含 0」;上限框 lo = hi 夹成一条线,没意义
function isRange(x: unknown, allowPoint: boolean): x is [number, number] {
  return Array.isArray(x) && x.length === 2 && isNum(x[0]) && isNum(x[1]) && (allowPoint ? x[0] <= x[1] : x[0] < x[1]);
}

// 颜色限定 #rrggbb:lw-charts 解析不了的颜色会直接抛错(整页白屏),<input type=color> 也只认这种
function isColor(x: unknown): x is string {
  return typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
}

// 只看外形会放过 2026-99-01 这种不存在的日期:按 UTC 解析再格式化回来,一致才算真日期
export function isDate(x: unknown): x is string {
  return (
    typeof x === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(x) &&
    !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) &&
    new Date(`${x}T00:00:00Z`).toISOString().slice(0, 10) === x
  );
}
function isInt(x: unknown, lo: number, hi: number): x is number {
  return Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;
}

function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}
function isFit(x: unknown): x is Fit {
  return (
    isObj(x) &&
    isStr(x.target) &&
    isDate(x.start) &&
    isDate(x.end) &&
    x.start < x.end &&
    isNum(x.alpha) &&
    isNum(x.beta) &&
    x.beta !== 0 &&
    isNum(x.r)
  );
}

/** 缺省或 (0, 1] */
function isOpacity(x: unknown): boolean {
  return x === undefined || (isNum(x) && x > 0 && x <= 1);
}

function isRender(x: unknown): x is LayerRender {
  if (!isObj(x)) return false;
  if (x.kind === 'signed' || x.kind === 'candle' || x.kind === 'volume') return true;
  if (x.kind === 'events') return isOpacity(x.opacity);
  if (x.kind === 'markers')
    return (
      (x.shape === 'up' || x.shape === 'down') &&
      (x.text === undefined || (isObj(x.text) && Object.values(x.text).every(isStr)))
    );
  if (x.kind === 'background') return isOpacity(x.opacity) && (x.strip === undefined || x.strip === true);

  return (
    x.kind === 'line' && (x.baseline === undefined || isNum(x.baseline)) && (x.step === undefined || x.step === true)
  );
}
function isRefLine(x: unknown): x is RefLine {
  return (
    isObj(x) &&
    isNum(x.price) &&
    isStr(x.title) &&
    (x.color === undefined || isColor(x.color)) &&
    (x.tint === undefined || x.tint === 'above' || x.tint === 'below')
  );
}
function isPercentile(x: unknown): x is PercentileBand {
  return (
    isObj(x) &&
    (x.riskTail === undefined || x.riskTail === 'low' || x.riskTail === 'high') &&
    (x.since === undefined || isDate(x.since))
  );
}

// 序列 id 里不能有取数请求键的分隔符(| @ #,见 useSeriesData 的 requestKey):
// 否则 "ust2y@5" 这种导入后会被拆成「ust2y、平移 5 天」,图上画的和 JSON 写的不是一回事
function isSeriesId(x: unknown): x is string {
  return isStr(x) && !/[|@#]/.test(x);
}

function isCalc(x: unknown): x is Calc {
  return (
    isObj(x) && (x.op === '-' || x.op === '/') && isSeriesId(x.series) && (x.fill === undefined || x.fill === true)
  );
}

// 旧写法 periods(第二版前):写坏了仍整张拒收(行为照旧),合法的在 canonicalLayer 里并进 inputs。
// inputs 这里不拦:整个字段写坏或逐项不合 schema,都在 canonicalLayer 里丢掉回默认(同留白 / 坏画线,不整张拒收)
function isIndicator(x: unknown): x is Indicator {
  if (!isObj(x) || typeof x.id !== 'string' || !Object.hasOwn(INDICATORS, x.id)) return false;
  const periods = INDICATORS[x.id as IndicatorId].inputs?.periods;

  return x.periods === undefined || (!!periods && isInputValue(periods, x.periods));
}

/**
 * 参数逐项过 schema:未定义的键(Object.hasOwn,原型链上的 toString 之类不算)、越界 / 类型错的值、坏序列 id 丢掉回默认;
 * 全丢光返回 undefined(不带 inputs 字段)。以后收窄参数范围,旧存档照样能开
 */
function validInputs(id: IndicatorId, x: Record<string, unknown>): Inputs | undefined {
  const spec: Record<string, InputSpec> = INDICATORS[id].inputs ?? {};
  const kept = Object.entries(x).filter(
    ([k, v]) => Object.hasOwn(spec, k) && (spec[k].kind === 'series' ? isSeriesId(v) : isInputValue(spec[k], v)),
  );

  return kept.length ? (Object.fromEntries(kept) as Inputs) : undefined;
}

/** 规范化后的 hiddenPlots:只留字符串、去重,空了不带 */
function withHiddenPlots(ind: Indicator): { hiddenPlots?: string[] } {
  const keys = Array.isArray(ind.hiddenPlots) ? [...new Set(ind.hiddenPlots.filter(isStr))] : [];
  return keys.length ? { hiddenPlots: keys } : {};
}

/** 规范化后的 inputs 字段:旧写法 periods 并进来(inputs 里写了的优先),有合法的才带 */
function withInputs(ind: Indicator): { inputs?: Inputs } {
  const legacy = (ind as { periods?: unknown }).periods;
  // 类型上是对象,但 JSON 里可能是 null / 数组 / 字符串(isIndicator 不拦)
  const raw = { ...(legacy !== undefined && { periods: legacy }), ...(isObj(ind.inputs) ? ind.inputs : {}) };
  const inputs = validInputs(ind.id, raw);

  return inputs ? { inputs } : {};
}

function isPoint(x: unknown): x is DrawingPoint {
  return isObj(x) && isDate(x.time) && isNum(x.value);
}

function isText(x: unknown): x is string {
  return isStr(x) && x.trim() !== '';
}

// 各种画线的字段校验,按 kind 查表:Record 要求每种都填,新加画线种类漏了这里编译就不过
const DRAWING_FIELDS: Record<Drawing['kind'], (x: Record<string, unknown>) => boolean> = {
  trend: (x) => isPoint(x.a) && isPoint(x.b),
  ray: (x) => isPoint(x.a) && isPoint(x.b),
  hline: (x) => isNum(x.value),
  hray: (x) => isPoint(x.a),
  channel: (x) => isPoint(x.a) && isPoint(x.b) && isPoint(x.c),
  text: (x) => isPoint(x.a) && isText(x.text) && (x.box === undefined || x.box === true),
  callout: (x) => isPoint(x.a) && isPoint(x.b) && isText(x.text),
  rect: (x) => isPoint(x.a) && isPoint(x.b) && (x.extend === undefined || x.extend === true),
  regression: (x) =>
    isPoint(x.a) &&
    isPoint(x.b) &&
    (x.extend === undefined || x.extend === true) &&
    (x.log === undefined || x.log === true),
  vline: (x) => isDate(x.time) && (x.paneOnly === undefined || x.paneOnly === true),
};

function isDrawing(x: unknown): x is Drawing {
  // hasOwn:认不出的 kind(别的版本的画线、'toString' 这类原型上的名字)一律不算
  return (
    isObj(x) &&
    isStr(x.id) &&
    isStr(x.kind) &&
    Object.hasOwn(DRAWING_FIELDS, x.kind) &&
    DRAWING_FIELDS[x.kind as Drawing['kind']](x) &&
    (x.color === undefined || isColor(x.color)) &&
    (x.dash === undefined || (isStr(x.dash) && Object.hasOwn(LINE_DASH, x.dash))) &&
    (x.locked === undefined || x.locked === true)
  );
}

function isLayer(x: unknown): x is Layer {
  return (
    isObj(x) &&
    isStr(x.id) &&
    isStr(x.scale) &&
    isColor(x.color) &&
    isSeriesId(x.series) &&
    (x.calc === undefined || isCalc(x.calc)) &&
    (x.shift === undefined || isInt(x.shift, -MAX_SHIFT, MAX_SHIFT)) &&
    (x.fit === undefined || isFit(x.fit)) &&
    (x.title === undefined || isStr(x.title)) &&
    (x.hidden === undefined || x.hidden === true) &&
    (x.render === undefined || isRender(x.render)) &&
    (x.refLines === undefined || (Array.isArray(x.refLines) && x.refLines.every(isRefLine))) &&
    (x.percentile === undefined || isPercentile(x.percentile)) &&
    // 标记图层(竖线、色带)的值只是 0 / 1 标志、成交量柱按期求和,都不能同时是指标(编辑器里加不出,手写 JSON 也拒收)
    (x.indicator === undefined ||
      (isIndicator(x.indicator) &&
        !(isObj(x.render) && (MARK_KINDS.has(x.render.kind) || x.render.kind === 'volume')))) &&
    // 画线不能挂在标记图层上(竖线、色带挂隐形 0~1 轴,纵坐标没有意义)。成交量不在这里拦(canOwnDrawings 拦的是新画):
    // 导入校验不过 = 整张图载不回来,挂在成交量上的旧画线照常载入、照常画,只是不能再往上新加
    (x.drawings === undefined ||
      (Array.isArray(x.drawings) && x.drawings.every(isDrawing) && !(isObj(x.render) && MARK_KINDS.has(x.render.kind))))
  );
}

function pt(p: DrawingPoint): DrawingPoint {
  return { time: p.time, value: p.value };
}

// 各种画线按字段白名单重建,同 DRAWING_FIELDS 按 kind 查表、要求填全
const CANONICAL_DRAWING: { [K in Drawing['kind']]: (d: Extract<Drawing, { kind: K }>) => Drawing } = {
  trend: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), b: pt(d.b) }),
  ray: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), b: pt(d.b) }),
  hline: (d) => ({ id: d.id, kind: d.kind, value: d.value }),
  hray: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a) }),
  channel: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), b: pt(d.b), c: pt(d.c) }),
  text: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), text: d.text, ...(d.box && { box: true as const }) }),
  callout: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), b: pt(d.b), text: d.text }),
  rect: (d) => ({ id: d.id, kind: d.kind, a: pt(d.a), b: pt(d.b), ...(d.extend && { extend: true as const }) }),
  regression: (d) => ({
    id: d.id,
    kind: d.kind,
    a: pt(d.a),
    b: pt(d.b),
    ...(d.extend && { extend: true as const }),
    ...(d.log && { log: true as const }),
  }),
  vline: (d) => ({ id: d.id, kind: d.kind, time: d.time, ...(d.paneOnly && { paneOnly: true as const }) }),
};

function canonicalDrawing(d: Drawing): Drawing {
  // 按 kind 取对应那一项;联合类型下 TS 认不出 d 和 CANONICAL_DRAWING[d.kind] 是同一种,只能断言(同 drawings.ts 的 GEOM)
  return {
    ...CANONICAL_DRAWING[d.kind](d as never),
    ...(d.color && { color: d.color }),
    ...(d.dash && { dash: d.dash }),
    ...(d.locked && { locked: true as const }),
  };
}

function canonicalRender(r: LayerRender): LayerRender {
  if (r.kind === 'events') return { kind: r.kind, ...(r.opacity !== undefined ? { opacity: r.opacity } : {}) };
  if (r.kind === 'markers')
    return { kind: r.kind, shape: r.shape, ...(r.text ? { text: Object.fromEntries(Object.entries(r.text)) } : {}) };
  if (r.kind === 'background')
    return {
      kind: r.kind,
      ...(r.opacity !== undefined ? { opacity: r.opacity } : {}),
      ...(r.strip ? { strip: true as const } : {}),
    };
  if (r.kind !== 'line') return { kind: r.kind };

  return {
    kind: r.kind,
    ...(r.baseline !== undefined ? { baseline: r.baseline } : {}),
    ...(r.step ? { step: true as const } : {}),
  };
}
function canonicalRefLine(r: RefLine): RefLine {
  return {
    price: r.price,
    title: r.title,
    ...(r.color !== undefined ? { color: r.color } : {}),
    ...(r.tint ? { tint: r.tint } : {}),
  };
}
function canonicalPercentile(p: PercentileBand): PercentileBand {
  return {
    ...(p.riskTail ? { riskTail: p.riskTail } : {}),
    ...(p.since ? { since: p.since } : {}),
  };
}

/**
 * 按字段白名单、固定顺序重建图层(id、series、calc、scale、color、shift、fit、title、hidden、render、refLines、percentile、indicator、drawings):载入的 JSON 里多出来的字段(比如数据)一律丢掉,
 * 守住「图层不存数据」;编辑操作改 shift / fit 后也走这里,先改哪个字段都一样,复制出去的 JSON 再导入文本原样不变。
 */
function canonicalLayer(l: Layer): Layer {
  return {
    id: l.id,
    series: l.series,
    ...(l.calc ? { calc: { op: l.calc.op, series: l.calc.series, ...(l.calc.fill && { fill: true as const }) } } : {}),
    scale: l.scale,
    color: l.color,
    ...(l.shift ? { shift: l.shift } : {}),
    ...(l.fit
      ? {
          fit: {
            target: l.fit.target,
            start: l.fit.start,
            end: l.fit.end,
            alpha: l.fit.alpha,
            beta: l.fit.beta,
            r: l.fit.r,
          },
        }
      : {}),
    ...(l.title !== undefined ? { title: l.title } : {}),
    ...(l.hidden ? { hidden: true as const } : {}),
    ...(l.render ? { render: canonicalRender(l.render) } : {}),
    ...(l.refLines ? { refLines: l.refLines.map(canonicalRefLine) } : {}),
    ...(l.percentile ? { percentile: canonicalPercentile(l.percentile) } : {}),
    ...(l.indicator
      ? { indicator: { id: l.indicator.id, ...withInputs(l.indicator), ...withHiddenPlots(l.indicator) } }
      : {}),
    // 改成标记图层(setLayerRender 换成竖线 / 色带)时画线跟着丢:留着的话存档下次校验不过,整张图都载不回来
    ...(l.drawings?.length && !isMarkLayer(l) ? { drawings: l.drawings.map(canonicalDrawing) } : {}),
  };
}

// 'new' 是 PaneTarget 里「新开一格」的保留字,格不能叫这个
function isPane(x: unknown): x is Pane {
  return (
    isObj(x) &&
    isStr(x.id) &&
    x.id !== 'new' &&
    typeof x.stretch === 'number' &&
    Number.isFinite(x.stretch) &&
    x.stretch > 0 &&
    Array.isArray(x.scales) &&
    x.scales.every(isScale) &&
    Array.isArray(x.layers) &&
    x.layers.every(isLayer) &&
    (x.desc === undefined || isStr(x.desc))
  );
}

function allUnique(ids: string[]) {
  return new Set(ids).size === ids.length;
}

/**
 * id 唯一性:格 / 图层 / 独立轴 / 画线的 id 全文档唯一(渲染层按图层 id 建 Map,重复会让多条图层坍缩成一条);
 * 内置轴 'right' / 'left' 每格各有一根,只要求格内不重复。
 */
function idsUnique(panes: Pane[]): boolean {
  return (
    allUnique(
      panes.flatMap((p) => [
        p.id,
        ...p.layers.flatMap((l) => [l.id, ...(l.drawings ?? []).map((d) => d.id)]),
        ...p.scales.filter((s) => s.side === 'overlay').map((s) => s.id),
      ]),
    ) && panes.every((p) => allUnique(p.scales.map((s) => s.id)))
  );
}

/**
 * 认不出的画线只丢那一条,不连累整张图:别的版本(比如新加了画线种类的分支)存的图,在不认识那种画线的版本里打开,
 * 整份校验不过会被当成空图,随后的自动保存再把空图写回去,原存档就没了(2026-11-10 切分支时撞上过)
 */
function dropBadDrawings(panes: unknown[]): unknown[] {
  return panes.map((p) =>
    isObj(p) && Array.isArray(p.layers)
      ? {
          ...p,
          layers: p.layers.map((l) =>
            isObj(l) && Array.isArray(l.drawings) ? { ...l, drawings: l.drawings.filter(isDrawing) } : l,
          ),
        }
      : p,
  );
}

/**
 * 结构不对 / id 冲突返回 null(坏画线例外:只丢那一条,见 dropBadDrawings);标题不是字符串也整张拒收 ——
 * 标题只会是编辑器自己写的字符串,不是就说明这份 JSON 不是本编辑器出的,不按「只丢那一项」放行。
 * 通过则过一遍 normalize(修补引用不一致这类可自愈的问题)。
 */
export function parseChartDoc(x: unknown): ChartDoc | null {
  if (!isObj(x) || x.v !== 1 || !Array.isArray(x.panes) || (x.title !== undefined && !isStr(x.title))) return null;
  const raw = dropBadDrawings(x.panes);
  if (!raw.every(isPane) || !idsUnique(raw)) return null;

  // 按字段白名单重建:载入的 JSON 里多出来的字段一律丢掉
  const panes = raw.map((p) => ({
    id: p.id,
    stretch: p.stretch,
    scales: p.scales.map(canonicalScale),
    layers: p.layers.map(canonicalLayer),
    ...(p.desc !== undefined ? { desc: p.desc } : {}),
  }));

  // 留白不合法只丢这一项(回默认),不整张拒收:理由同 dropBadDrawings
  const margins = canonicalMargins(x.margins);
  const range = canonicalRange(x.range);

  return normalize({
    v: 1,
    ...(x.title ? { title: x.title } : {}),
    ...(margins ? { margins } : {}),
    ...(range ? { range } : {}),
    panes,
  });
}
