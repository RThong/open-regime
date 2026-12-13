// 「产业监控」(看板 AI › 产业 首块):阶段 + 综合分 0–100 + 维度卡 + 历史图。组织照 shared/calc/stampede。
// 服务端用 monitorHistory 逐日算历史(综合分、阶段色带),前端用 monitorSnapshot 算当前卡片 —— 同一套纯函数、同一份输入
// (全部来自 /api/regime:服务端每次请求现算并把用到的价格 / 读库序列一起发出),两边读数一致。
//
// ⚠️ AI 这一轮只有一个周期,没法回测:权重和阈值是按判断定的,属于「观测」不是「信号」。
// 来源:整体 ROIC − WACC 的 8pp 出自中金 2026-11-09 研报(2015–2023 年均差);CDS 分界线、毛利率 3pp / 8pp、
// 125 日均线与 −10% 满分等参数是 AI 拟定、用户 2026-12-13 认可的初始值。
//
// 无前视:季频读数(ROIC / WACC / 融资 / 上游财报)的日期是**数据所属期末**,财报要 3~6 周后才发 →
// 历史里一律推后 45 天才生效(QUARTER_LAG_DAYS),两次申报之间保持不变(台阶)。
// 日频(CDS / 市场定价):卡片颜色换档要连续 3 天确认;分数取最近 3 天原始值的中位数再给分(单日尖刺不算,变坏变好对称)
// —— 两者口径不同:颜色要 3 天都在新档才切,分数第 2 天就会动(中位数已过线)。用户 2026-12-13 定。
import { calQuarter, quarterEnd } from './calQuarter';
import { weekdaysBetween } from './freshness';

export type Point = { date: string; value: number };
export type SeriesMap = Partial<Record<string, Point[]>>;

/** 0 正常 · 1 黄 · 2 红 */
export type Level = 0 | 1 | 2;

/** 主线(手写常量,主线变了再改) */
export const MAIN_THEME = '主线:AI(上半场起点 2022-11 ChatGPT)';
/** 历史图起点 */
export const HISTORY_START = '2023-01-01';

const DAY = 86_400_000;
const QUARTER_LAG_DAYS = 45;
// 季频读数超过这么久没新点 = 源停了,当缺数(两次申报最多隔约 130 天)
const QUARTER_MAX_AGE_DAYS = 200;
// 日频读数在当天之前多少天内有点才算(节假日 / 两边日历不齐)
// 日频读数缺数时沿用最近一点,最多隔 5 个工作日(按工作日不按日历日:DTCC 的 CDS 成交稀,
// 碰上假日常断 7~8 个日历日 —— 2025-08-05→08-12、劳工节 08-27→09-04、圣诞 12-22→12-30 —— 按日历日 5 天会在覆盖率上闪断一天)
const DAILY_MAX_WEEKDAYS = 5;
const CONFIRM_DAYS = 3;
const MA_DAYS = 125;
// 「均线拐头向下」= 今天的 125 日均线低于 20 个交易日前
const MA_SLOPE_DAYS = 20;

const BUYERS = ['MSFT', 'GOOGL', 'AMZN', 'META', 'ORCL'] as const;
/** 四家巨头 CDS 均值用哪四家(AI CDS 那组的显示名) */
const BIG_CDS = ['Microsoft', 'Alphabet', 'Amazon', 'Meta'] as const;
// 上游毛利率用单季(imGmQ*,服务端从库里单季营收 / 成本现算),不用 fund:*:gm(TTM,再取近 4 季高点等于平滑两层)

/** 产业监控读的全部序列(注册表 id):前端按这份取数,服务端按这份拼 SeriesMap */
export const MONITOR_SERIES = [
  'buyerRoic',
  'buyerRoicMarginal',
  'buyerWacc',
  'fund:buyerDebtFinancing',
  ...BUYERS.map((t) => `fund:${t}:capex`),
  'imGmQNvda',
  'fund:NVDA:revGrowth',
  'imGmQMu',
  'fund:MU:revGrowth',
  'cds:Oracle',
  ...BIG_CDS.map((n) => `cds:${n}`),
  'lmeCopper3m',
  // SLV / GLD / SMH 收盘:服务端随产业监控一起发(regime 缓存里那份),页头与历史图用同一份价格
  'imSlv',
  'imGld',
  'imSmh',
] as const;

function clamp(v: number, lo: number, hi: number) {
  return Math.min(Math.max(v, lo), hi);
}
/** 分段线性:from 给 0 分,to 给满分(同 stampede 的 lin) */
function lin(v: number, from: number, to: number, pts: number) {
  return clamp(((v - from) / (to - from)) * pts, 0, pts);
}
function addDays(date: string, n: number) {
  return new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
}
function daysBetween(a: string, b: string) {
  return (Date.parse(b) - Date.parse(a)) / DAY;
}

/** 两条同日相除 / 相减(内连接) */
function join(a: Point[] = [], b: Point[] = [], f: (x: number, y: number) => number): Point[] {
  const m = new Map(b.map((p) => [p.date, p.value]));
  return a.flatMap((p) => (m.has(p.date) ? [{ date: p.date, value: f(p.value, m.get(p.date)!) }] : []));
}

/** 按日历季度对齐后相加(各家财季期末不同);某季缺任一家就不出。点落在日历季末 */
function sumByQuarter(series: Point[][]): Point[] {
  const maps = series.map((s) => new Map(s.map((p) => [calQuarter(p.date), p.value])));
  const quarters = [...maps[0].keys()].filter((q) => maps.every((m) => m.has(q))).toSorted();
  return quarters.map((q) => ({ date: quarterEnd(q), value: maps.reduce((s, m) => s + m.get(q)!, 0) }));
}

/**
 * 几家的均值:在任一家有点的日子上,每家取 5 个工作日内最近的值,四家都取得到才出点。
 * 不要求同一天:DTCC 成交稀,四家同日都有成交的日子很少(2026-06-03 之后要到 06-16 才又凑齐)
 */
function asOfMean(series: Point[][]): Point[] {
  const dates = [...new Set(series.flatMap((s) => s.map((p) => p.date)))].toSorted();
  return dates.flatMap((d) => {
    const vals = series
      .map((s) => s.findLast((p) => p.date <= d))
      .filter((p) => p && weekdaysBetween(p.date, d) < DAILY_MAX_WEEKDAYS);
    return vals.length === series.length
      ? [{ date: d, value: vals.reduce((sum, p) => sum + p!.value, 0) / vals.length }]
      : [];
  });
}

export type MonitorInputs = Record<ItemKey, Point[]>;

/** 注册表 id → 各项原始输入 */
export function buildInputs(s: SeriesMap): MonitorInputs {
  const capex = sumByQuarter(BUYERS.map((t) => s[`fund:${t}:capex`] ?? []));
  const debt = (s['fund:buyerDebtFinancing'] ?? []).map((p) => ({
    date: quarterEnd(calQuarter(p.date)),
    value: p.value,
  }));

  return {
    marg: join(s.buyerRoicMarginal, s.buyerWacc, (a, b) => a - b),
    overall: join(s.buyerRoic, s.buyerWacc, (a, b) => a - b),
    orclCds: s['cds:Oracle'] ?? [],
    bigCds: asOfMean(BIG_CDS.map((n) => s[`cds:${n}`] ?? [])),
    debtCapex: join(debt, capex, (a, b) => (a / b) * 100),
    nvdaGm: s.imGmQNvda ?? [],
    nvdaRev: s['fund:NVDA:revGrowth'] ?? [],
    muGm: s.imGmQMu ?? [],
    muRev: s['fund:MU:revGrowth'] ?? [],
    copper: s.lmeCopper3m ?? [],
    silverGold: join(s.imSlv, s.imGld, (a, b) => a / b),
    smh: s.imSmh ?? [],
  };
}

/** 某项在某个点的读数:value = 卡片上显示的数,level = 卡片颜色,pts = 计分 */
export type State = { date: string; value: number; level: Level; pts: number };

/** 阈值三档:越大越差(above)或越小越差(below) */
function bands(v: number, yellow: number, red: number, worseWhen: 'up' | 'down'): Level {
  if (worseWhen === 'up') return v > red ? 2 : v >= yellow ? 1 : 0;
  return v < red ? 2 : v < yellow ? 1 : 0;
}

/** 最近 3 天原始值的中位数(日频项的计分输入;不足 3 天用已有的) */
function median3(values: number[], i: number): number {
  const w = values.slice(Math.max(0, i - CONFIRM_DAYS + 1), i + 1).toSorted((a, b) => a - b);
  return w[Math.floor(w.length / 2)];
}

/** 日频换档要连续 3 天:原始档位连续 3 天都是新档才切过去 */
function confirmed<T>(raw: T[], first: T): T[] {
  return raw.reduce<T[]>((acc, r, i) => {
    const prev = i ? acc[i - 1] : first;
    const run = raw.slice(Math.max(0, i - CONFIRM_DAYS + 1), i + 1);
    acc.push(run.length === CONFIRM_DAYS && run.every((x) => x === r) ? r : prev);
    return acc;
  }, []);
}

/** 季频阈值项(ROIC 差、融资比):值即读数 */
function thresholdStates(pts: Point[], level: (v: number) => Level, score: (v: number) => number): State[] {
  return pts.map((p) => ({ date: p.date, value: p.value, level: level(p.value), pts: score(p.value) }));
}

/** CDS(日频):分数按最近 3 天中位数给;卡片颜色换档要连续 3 天。value = 当天值 */
function cdsStates(pts: Point[], yellow: number, red: number, from: number, to: number, max: number): State[] {
  const lv = confirmed(
    pts.map((p) => bands(p.value, yellow, red, 'up')),
    0 as Level,
  );
  const raw = pts.map((p) => p.value);
  return pts.map((p, i) => ({ date: p.date, value: p.value, level: lv[i], pts: lin(median3(raw, i), from, to, max) }));
}

/**
 * 毛利率:比近 4 个季度(含本季)高点低了多少 pp。低 < 3 正常;≥ 3 黄;连续 2 季都低 ≥ 8 红(用户 2026-12-13 收紧:
 * 一次性计提只拉低一季,亮不了红;原先「≥ 8 且连续 2 季下降」会让 H20 那季亮红)。
 * 分数:低 0pp 给 0 分、低 10pp 给满分。value = 低了多少 pp。
 */
function gmStates(pts: Point[], max: number): State[] {
  const drops = pts.map((p, i) => Math.max(...pts.slice(Math.max(0, i - 3), i + 1).map((x) => x.value)) - p.value);

  return pts.map((p, i) => {
    const drop = drops[i];
    const level: Level = drop >= 8 && i >= 1 && drops[i - 1] >= 8 ? 2 : drop >= 3 ? 1 : 0;
    return { date: p.date, value: drop, level, pts: lin(drop, 0, 10, max) };
  });
}

/** 营收同比:红 = 同比 < 0;黄 = 同比连续 2 季回落;分数按档位(正常 0、黄一半、红满分)。value = 同比 % */
function revStates(pts: Point[], max: number): State[] {
  return pts.map((p, i) => {
    const easing2 = i >= 2 && p.value < pts[i - 1].value && pts[i - 1].value < pts[i - 2].value;
    const level: Level = p.value < 0 ? 2 : easing2 ? 1 : 0;
    return { date: p.date, value: p.value, level, pts: (max * level) / 2 };
  });
}

/**
 * 市场定价:偏离度 = 价格 ÷ 125 日均线 − 1。站上 / 跌破要连续 3 天才算。
 * 颜色:在均线上方 → 正常;跌破 → 黄;跌破且均线拐头向下(低于 20 个交易日前)→ 红。
 * 分数:最近 3 天偏离度的中位数,≥ 0 给 0 分、−10% 给满分。value = 当天偏离度 %
 */
function maStates(pts: Point[], max: number): State[] {
  const ma = pts.map((_, i) =>
    i + 1 >= MA_DAYS ? pts.slice(i + 1 - MA_DAYS, i + 1).reduce((s, x) => s + x.value, 0) / MA_DAYS : NaN,
  );
  const rows = pts.flatMap((p, i) => (Number.isFinite(ma[i]) ? [{ p, i, dev: p.value / ma[i] - 1 }] : []));
  const below = confirmed(
    rows.map((r) => r.dev < 0),
    false,
  );

  const devs = rows.map((r) => r.dev);

  return rows.map((r, j) => {
    const slopeDown = r.i >= MA_SLOPE_DAYS && ma[r.i] < ma[r.i - MA_SLOPE_DAYS];
    const level: Level = !below[j] ? 0 : slopeDown ? 2 : 1;
    return { date: r.p.date, value: r.dev * 100, level, pts: lin(median3(devs, j), 0, -0.1, max) };
  });
}

export type Freq = 'q' | 'd';
type ItemDef = {
  key: string;
  dim: DimKey;
  label: string;
  unit: string;
  max: number;
  freq: Freq;
  states: (pts: Point[]) => State[];
  /** 卡片上的分界线说明 */
  rule: string;
};

export type DimKey = 'return' | 'finance' | 'upstream' | 'market';

/** 维度(分数条上的名字) */
export const DIMS: Record<DimKey, { title: string; max: number }> = {
  return: { title: '回报', max: 45 },
  finance: { title: '融资', max: 30 },
  upstream: { title: '上游', max: 15 },
  market: { title: '市场定价', max: 10 },
};

const MKT = 10 / 3;

/** 计分项。满分即权重;卡片颜色与分数是两套规则(颜色给人看档位,分数连续) */
export const ITEMS = [
  {
    key: 'marg',
    dim: 'return',
    label: '边际 ROIC − WACC',
    unit: 'pp',
    max: 25,
    freq: 'q',
    rule: '正常 ≥ +1pp · 黄 −1~+1(WACC 误差带)· 红 < −1;+5pp 0 分、−5pp 满分',
    states: (p) =>
      thresholdStates(
        p,
        (v) => (v >= 1 ? 0 : v >= -1 ? 1 : 2),
        (v) => lin(v, 5, -5, 25),
      ),
  },
  {
    key: 'overall',
    dim: 'return',
    label: '整体 ROIC − WACC',
    unit: 'pp',
    max: 20,
    freq: 'q',
    rule: '正常 ≥ 8pp(中金 2015–2023 均差)· 黄 0~8 · 红 < 0;+8pp 0 分、0pp 满分',
    states: (p) =>
      thresholdStates(
        p,
        (v) => (v >= 8 ? 0 : v >= 0 ? 1 : 2),
        (v) => lin(v, 8, 0, 20),
      ),
  },
  {
    key: 'orclCds',
    dim: 'finance',
    label: 'ORCL 5Y CDS',
    unit: 'bp',
    max: 10,
    freq: 'd',
    rule: '正常 < 150 · 黄 150~300 · 红 > 300(连续 3 天才换色);分数按 3 天中位数,100bp 0 分、400bp 满分',
    states: (p) => cdsStates(p, 150, 300, 100, 400, 10),
  },
  {
    key: 'bigCds',
    dim: 'finance',
    label: '四家巨头 CDS 均值(MSFT/GOOGL/AMZN/META)',
    unit: 'bp',
    max: 5,
    freq: 'd',
    rule: '正常 < 60 · 黄 60~100 · 红 > 100(连续 3 天才换色);分数按 3 天中位数,40bp 0 分、150bp 满分',
    states: (p) => cdsStates(p, 60, 100, 40, 150, 5),
  },
  {
    key: 'debtCapex',
    dim: 'finance',
    label: '买方净债务融资 ÷ capex(TTM,五家合计)',
    unit: '%',
    max: 15,
    freq: 'q',
    rule: '正常 < 10% · 黄 10~30% · 红 > 30%;0% 0 分、50% 满分',
    states: (p) =>
      thresholdStates(
        p,
        (v) => bands(v, 10, 30, 'up'),
        (v) => lin(v, 0, 50, 15),
      ),
  },
  {
    key: 'nvdaGm',
    dim: 'upstream',
    label: 'NVDA 单季毛利率(比近 4 季高点低)',
    unit: 'pp',
    max: 4,
    freq: 'q',
    rule: '正常低 < 3pp · 黄 ≥ 3pp · 红 = 连续 2 季都低 ≥ 8pp;低 0pp 0 分、10pp 满分。一次性计提(如 NVDA 2025-04 的 H20 存货减值)会亮黄并计满该季分值,亮不了红;真正的高点回落要连续两季低 8pp 以上才亮红',
    states: (p) => gmStates(p, 4),
  },
  {
    key: 'nvdaRev',
    dim: 'upstream',
    label: 'NVDA 单季营收同比',
    unit: '%',
    max: 4,
    freq: 'q',
    rule: '黄 = 同比连续 2 季回落 · 红 = 同比 < 0;正常 0 分、黄一半、红满分',
    states: (p) => revStates(p, 4),
  },
  {
    key: 'muGm',
    dim: 'upstream',
    label: 'MU 单季毛利率(比近 4 季高点低)',
    unit: 'pp',
    max: 3.5,
    freq: 'q',
    rule: '正常低 < 3pp · 黄 ≥ 3pp · 红 = 连续 2 季都低 ≥ 8pp;低 0pp 0 分、10pp 满分。一次性计提(如 NVDA 2025-04 的 H20 存货减值)会亮黄并计满该季分值,亮不了红;真正的高点回落要连续两季低 8pp 以上才亮红',
    states: (p) => gmStates(p, 3.5),
  },
  {
    key: 'muRev',
    dim: 'upstream',
    label: 'MU 单季营收同比',
    unit: '%',
    max: 3.5,
    freq: 'q',
    rule: '黄 = 同比连续 2 季回落 · 红 = 同比 < 0;正常 0 分、黄一半、红满分',
    states: (p) => revStates(p, 3.5),
  },
  {
    key: 'copper',
    dim: 'market',
    label: 'LME 铜(偏离 125 日均线)',
    unit: '%',
    max: MKT,
    freq: 'd',
    rule: '均线上方正常 · 跌破黄 · 跌破且均线拐头向下(低于 20 个交易日前)红,站上 / 跌破连续 3 天才换色;分数按 3 天中位数,0 给 0 分、−10% 满分',
    states: (p) => maStates(p, MKT),
  },
  {
    key: 'silverGold',
    dim: 'market',
    label: '银 ÷ 金(SLV / GLD,偏离 125 日均线)',
    unit: '%',
    max: MKT,
    freq: 'd',
    rule: '同铜',
    states: (p) => maStates(p, MKT),
  },
  {
    key: 'smh',
    dim: 'market',
    label: 'SMH 半导体(偏离 125 日均线)',
    unit: '%',
    max: MKT,
    freq: 'd',
    rule: '同铜',
    states: (p) => maStates(p, MKT),
  },
] as const satisfies readonly ItemDef[];

export type ItemKey = (typeof ITEMS)[number]['key'];

/** 各项的读数序列:季频的生效日推后 45 天(不超过 now) */
function itemStates(inputs: MonitorInputs, now: string): Record<ItemKey, State[]> {
  return Object.fromEntries(
    ITEMS.map((it) => {
      const st = it.states(inputs[it.key]);
      const shifted =
        it.freq === 'q' ? st.map((s) => ({ ...s, date: [addDays(s.date, QUARTER_LAG_DAYS), now].toSorted()[0] })) : st;
      return [it.key, shifted];
    }),
  ) as Record<ItemKey, State[]>;
}

export type ItemReading = { key: ItemKey; state: State | undefined; periodDate?: string };
export type Score = { total: number; coverage: number; missing: ItemKey[] };

/** 各项读数 → 综合分:缺的项不计分,按能算的项的满分折算成 100 分制(用户定,不同于踩踏的「九项都齐才出点」) */
export function scoreOf(readings: { key: ItemKey; state: State | undefined }[]): Score {
  const known = readings.filter((r) => r.state);
  const maxOf = (k: ItemKey) => ITEMS.find((it) => it.key === k)!.max;
  const coverage = known.reduce((s, r) => s + maxOf(r.key), 0);
  const total = known.reduce((s, r) => s + r.state!.pts, 0);

  return {
    total: coverage ? Math.round((total / coverage) * 100) : NaN,
    coverage: Math.round(coverage),
    missing: readings.filter((r) => !r.state).map((r) => r.key),
  };
}

export type Stage = 'green' | 'yellow' | 'red';

/** 阶段只看回报:红 = 整体 ROIC − WACC < 0;绿 = 边际 − WACC ≥ +1pp;其余黄 */
export function stageOf(marg: number, overall: number): Stage {
  if (overall < 0) return 'red';
  return marg >= 1 ? 'green' : 'yellow';
}

/** 按季度的阶段(日期 = 季末,不推后) */
export function quarterlyStages(inputs: MonitorInputs): { date: string; stage: Stage }[] {
  const overall = new Map(inputs.overall.map((p) => [p.date, p.value]));
  return inputs.marg.flatMap((p) =>
    overall.has(p.date) ? [{ date: p.date, stage: stageOf(p.value, overall.get(p.date)!) }] : [],
  );
}

/** 当前阶段与它从哪一季开始(连续同色的第一季,如 2025Q4) */
export function currentStage(inputs: MonitorInputs): { stage: Stage; since: string; date: string } | null {
  const qs = quarterlyStages(inputs);
  const last = qs.at(-1);
  if (!last) return null;
  const breakAt = qs.findLastIndex((q) => q.stage !== last.stage);

  return { stage: last.stage, since: calQuarter(qs[breakAt + 1].date), date: last.date };
}

/** 序列在 date 当天或之前最近一点,最多回看 maxDays 天 */
function asOf(states: State[], date: string, freq: Freq): State | undefined {
  const hit = states.findLast((s) => s.date <= date);
  if (!hit) return undefined;
  // 季频按日历日;日频按工作日(weekdaysBetween 不含两端,隔 5 个工作日以内 = 中间最多 4 个)
  const fresh =
    freq === 'q'
      ? daysBetween(hit.date, date) <= QUARTER_MAX_AGE_DAYS
      : weekdaysBetween(hit.date, date) < DAILY_MAX_WEEKDAYS;
  return fresh ? hit : undefined;
}

function readAt(st: Record<ItemKey, State[]>, date: string): ItemReading[] {
  return ITEMS.map((it) => ({
    key: it.key,
    state: asOf(st[it.key], date, it.freq),
  }));
}

/** 历史与当前的时间轴:日频市场项的交易日并集,从 2023-01 起 */
function timeline(inputs: MonitorInputs): string[] {
  const daily = ITEMS.filter((it) => it.freq === 'd').flatMap((it) => inputs[it.key]);
  const dates = [...new Set(daily.map((p) => p.date))].filter((d) => d >= HISTORY_START).toSorted();
  if (dates.length) return dates;
  // 日频源全挂(CDS / Yahoo / 铜都拿不到):用最新一个季频点兜底,阶段和季频项照样算得出来
  const quarterly = ITEMS.filter((it) => it.freq === 'q').flatMap((it) => inputs[it.key].map((p) => p.date));
  return quarterly.length ? [quarterly.toSorted().at(-1)!] : [];
}

export type MonitorHistory = { score: Point[]; coverage: Point[]; stage: Record<Stage, Point[]> };

/** 逐日历史:综合分、满分覆盖(能算的项合计多少分)、三档阶段 0/1 标记(背景色带) */
export function monitorHistory(inputs: MonitorInputs): MonitorHistory {
  const dates = timeline(inputs);
  const st = itemStates(inputs, dates.at(-1) ?? '9999-12-31');
  // 阶段随季频读数一起推后 45 天、同样不超过最后一天 —— 最后一点与页头 / 当前综合分一致
  const now = dates.at(-1) ?? '9999-12-31';
  const stages = quarterlyStages(inputs).map((q) => ({
    ...q,
    date: [addDays(q.date, QUARTER_LAG_DAYS), now].toSorted()[0],
  }));
  const rows = dates.map((d) => ({ d, sc: scoreOf(readAt(st, d)), stage: stages.findLast((q) => q.date <= d)?.stage }));
  const flag = (s: Stage) => rows.flatMap((r) => (r.stage ? [{ date: r.d, value: r.stage === s ? 1 : 0 }] : []));

  return {
    score: rows.flatMap((r) => (Number.isFinite(r.sc.total) ? [{ date: r.d, value: r.sc.total }] : [])),
    coverage: rows.map((r) => ({ date: r.d, value: r.sc.coverage })),
    stage: { green: flag('green'), yellow: flag('yellow'), red: flag('red') },
  };
}

export type Snapshot = {
  date: string;
  readings: ItemReading[];
  score: Score;
  stage: ReturnType<typeof currentStage>;
};

/** 当前读数(卡片):最新一天各项的读数与综合分;季频项另给数据所属期末 */
export function monitorSnapshot(inputs: MonitorInputs): Snapshot | null {
  const date = timeline(inputs).at(-1);
  if (!date) return null;
  const st = itemStates(inputs, date);
  const readings = readAt(st, date).map((r) => {
    const it = ITEMS.find((x) => x.key === r.key)!;
    const raw = it.freq === 'q' && r.state ? it.states(inputs[it.key])[st[it.key].indexOf(r.state)] : undefined;
    return { ...r, periodDate: raw?.date };
  });

  return { date, readings, score: scoreOf(readings), stage: currentStage(inputs) };
}
