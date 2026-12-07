// 指标定义的类型(同 Pine 的 input.* / plot / bgcolor 声明),以及定义里共用的几个小函数

/** 一条序列的点(时间升序;time = 'YYYY-MM-DD') */
export type LinePoint = { time: string; value: number };
/** volume:有成交量的源(Yahoo)才带,周 / 月线按期求和 */
export type Bar = { time: string; open: number; high: number; low: number; close: number; volume?: number };

/**
 * 参数(同 Pine 的 input.*):number 带范围;series = 另一条注册表序列(同 input.source / input.symbol),
 * 指标除了源线还要读的腿(攻防的进攻腿);periods = 一组周期(EMA / RSI 一层画好几条,每条一个周期)。
 * ChartDoc 只存改过的值,parseChartDoc 按这里校验
 */
export type InputSpec =
  | { kind: 'number'; title: string; default: number; min: number; max: number; int?: true }
  | { kind: 'series'; title: string; default: string }
  | { kind: 'periods'; title: string; default: number[] };
export type InputValue = number | string | number[];
export type Inputs = Record<string, InputValue>;

/** 背景类 plot 的一类(同 Pine bgcolor 在几个常量色之间选色):点值 = 这一类在 classes 里的下标 */
export type PlotClass = { title: string; color: string; opacity: number };

/** 一个指标画的一样东西:一条线,或一组柱(MACD 柱),或背景色带。fillTo = 与另一条之间填色(布林带 2σ 通道) */
export type PlotSpec = {
  key: string;
  title: string;
  color: string;
  /** volume = 成交量柱:挂自己的隐形轴、只占格子底部一条(同 TradingView 的 Volume),画在线和蜡烛下面。
   *  background = 背景色带:点值是 classes 下标,渲染时按类拆成几条 0/1 背景子线(见 web 的 layerPoints.expandLayer)。
   *  markers = 箭头标记(同 Pine plotshape):点值经 text 查成文字;周 / 月线按期取最大(同标记图层) */
  kind: 'line' | 'signed' | 'volume' | 'background' | 'markers';
  fillTo?: { key: string; color: string };
  /** 挂在这条上的水平参考线(RSI 30/50/70):一组只挂一条,挂多条会在同一格重复画 */
  refLines?: { price: number; title: string }[];
  /** markers:箭头朝向(up 画在 K 线下方朝上、down 画在上方朝下,同 render.markers) */
  shape?: 'up' | 'down';
  /** markers:值 → 文字(同 render.markers.text) */
  text?: Record<string, string>;
  /** background 的各类 */
  classes?: PlotClass[];
  /** background:只画底部细带(同 render.background.strip) */
  strip?: true;
  /** 线宽(px,同 Pine plot 的 linewidth);缺省 1:指标叠在主线上,细线压得住 */
  linewidth?: number;
  /** 右轴出最新值标签(同 Pine plot 的 display.price_scale);缺省不出:EMA 一组十来个标签会把现货价签埋掉 */
  priceLabel?: true;
  /** 会改写历史(同 Pine「画回过去」):截到某天算出的那天值,可能和用全段算的不同。报警不能挂在这种输出上 */
  repaints?: true;
};

export type IndicatorCtx = {
  /** 当前是日线 */
  daily: boolean;
  /** 365 年线是默认那组自动带上的(7×24 资产、没自定义周期):这种只在日线上画(周线 365 根 ≈ 7 年,没意义);
   *  用户自己写了 365 就照画 */
  autoYear: boolean;
  /** 序列参数取到的点,键 = inputs 里 kind: 'series' 的参数名(和源线同周期、同平移) */
  series: Record<string, LinePoint[]>;
};

/** 带颜色的点(成交量柱按涨跌逐根上色) */
export type PlotPoint = LinePoint & { color?: string };

type Base = {
  /** 菜单里的名字 */
  label: string;
  /** 图例 / 卡片上的名字,带实际参数(同 TV 图例「RSI 14 close」) */
  title: (inputs: Inputs) => string;
  /** 默认画在哪:叠在源线那格(overlay),或新开一格(pane)。之后可以像普通图层一样挪格换轴 */
  place: 'overlay' | 'pane';
  /** 画哪几样(与数据无关,先于数据定下 → 渲染层可以先建好 series) */
  plots: (inputs: Inputs) => PlotSpec[];
  /** 参数 schema;没有 = 参数固定 */
  inputs?: Record<string, InputSpec>;
  /** 'D' = 固定在日线上算,周 / 月线取每期最后一个值(同 Pine indicator(timeframe = "D"));缺省按图上的点算 */
  timeframe?: 'D';
  /**
   * 序列参数只参与计算、输出全按源线的日期出点:判整张图是不是 7×24 时不算这些腿(BTC 周期的流动性腿是工作日序列,
   * 算进来会让整张图去周末、周线切不到周日)。缺省算:攻防的比值落在两条腿的共同日期上
   */
  legsOffAxis?: true;
};
/** 输入是一条线(画在图上的点,当收盘价用) */
export type CloseDef = Base & {
  /** 按 plots 的顺序给每样的点 */
  compute: (pts: LinePoint[], inputs: Inputs, ctx: IndicatorCtx) => LinePoint[][];
};
/** 输入是 K 线(要开收和成交量)而不是一条线;周 / 月线是聚合好的 K 线(量已按期求和) */
export type BarsDef = Base & {
  fromBars: (bars: Bar[]) => PlotPoint[][];
};

// 参数按 schema 已校验过(parseChartDoc / inputsOf),这里只做类型收窄
export function num(inputs: Inputs, k: string): number {
  return Number(inputs[k]);
}
export function list(inputs: Inputs, k: string): number[] {
  return inputs[k] as number[];
}
/** 一条线当收盘价(ta 的函数按 { time, close } 收) */
export function closes(pts: LinePoint[]): { time: string; close: number }[] {
  return pts.map((p) => ({ time: p.time, close: p.value }));
}
