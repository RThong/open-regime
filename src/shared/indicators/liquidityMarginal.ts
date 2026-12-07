// 流动性边际监控:Q 水量 / G 分布 / P 水温 三维各判 紧 / 平 / 松,按周(周三)输出。
// 规格见 docs/liquidity-marginal-panel-handoff.md(§3 判定规则、§5 已知误判),原型 docs/research/liquidity_marginal_prototype.py。
// 只判方向、不打总分,判据全部和自身历史比。上半是算法(流动性「边际」tab 的三维表也用它),下半是指标定义(三维各一格色带 + 双红背景)。
import { isBondHoliday } from '../calc/bondHolidays';
import { SIGNED_DOWN, SIGNED_UP } from '../colors';
import type { CloseDef, LinePoint, PlotClass, PlotSpec } from './types';

type Point = { date: string; value: number };
/** -1 紧 / 0 平 / 1 松 */
export type LiqState = -1 | 0 | 1;

/** 三维共用:state = 2 周确认后的生效状态,raw = 本周原始信号(两者分开存、分开显示) */
type Judged = { state: LiqState; raw: LiqState };
export type QRow = Judged & { pctl: number; d13: number };
export type GRow = Judged & { nUse: number; nOrd: number; mean: number; median: number; dev: number };
/** flavor 描述的是本周原始信号,不是生效状态 */
export type PRow = Judged & { chg: number; dsp: number; flavor: string };
/** reds = 生效状态为紧的维数;≥ 2 = 双红 */
export type LiqRow = { date: string; q?: QRow; g?: GRow; p?: PRow; reds: number };
type Dim = 'q' | 'g' | 'p';

export type LiqInputs = {
  /** 准备金(周三时点,十亿美元) */
  reserves: Point[];
  /** 隔夜正回购用量 RPONTTLD(十亿美元) */
  repo: Point[];
  sofr: Point[];
  iorb: Point[];
  /** 美债 1Y / 10Y(%) */
  y1: Point[];
  y10: Point[];
};

export const LIQ = {
  qWeeks: 13, // Q:准备金变化的窗口
  qHist: 156, // Q:分位要满 3 年历史
  qTight: 30,
  qLoose: 70,
  gDays: 10, // G:近 10 个营业日
  gMedian: 250, // G:SOFR−IORB 中枢 = 前 250 个营业日中位数
  gUse: 1, // 回购用量 ≥ 1B 算「有用量」
  // 常设回购便利 SRF 设立日:之前的回购用量是联储主动投放(2019-09 ~ 2020-06 天天几百亿),
  // 不是市场缺钱来借,不计;那段 G 只按价差判
  gSrf: '2021-07-28',
  gUseDays: 4,
  gDev: 5, // bp
  pDays: 20,
  pRate: 12.5, // bp,半次加息
  pFlat: 15, // bp,熊平早期
  confirm: 2, // 周:新状态连续 2 周相同才生效(三维都是)
  reds: 2, // 至少两维生效为紧 = 双红
};

// bp 比较前按数据精度取整:浮点 −1.8e−14 会把「偏离 = 0」判成松(review 实测 2022-11-09、2025-04-02)
function round4(x: number) {
  return Math.round(x * 1e4) / 1e4;
}

/** 升序日期里最后一个 ≤ d 的下标(没有 = −1) */
function lastAtOrBefore(dates: string[], d: string): number {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= d) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

/**
 * G 的特殊日:每月最后 2 个营业日、第 1 个营业日、15 号起的头 2 个营业日(覆盖节假日顺延;缴税日已含在内)。
 * 营业日 = 工作日去掉债市休市日(独立日历 `shared/calc/bondHolidays`,不看 SOFR 有没有值:
 * 2026-12-07 前用 SOFR 缺值反推,源头漏一天就会改写历史判定)。⚠️ 未结束的月份照样按日历推月末,
 * 不能拿「数据里该月最后两天」当月末 —— 那样当月数据每多一天,历史判定就会被改写。
 */
export function specialDays(sofrDates: string[]): Set<string> {
  if (!sofrDates.length) return new Set();
  const [y0, y1] = [Number(sofrDates[0].slice(0, 4)), Number(sofrDates[sofrDates.length - 1].slice(0, 4))];
  const months = Array.from({ length: (y1 - y0 + 1) * 12 }, (_, k) => [y0 + Math.floor(k / 12), k % 12] as const);

  return new Set(
    months.flatMap(([y, m]) => {
      const days = Array.from(
        { length: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() },
        (_, k) => new Date(Date.UTC(y, m, k + 1)),
      );
      const bdays = days
        .filter((d) => d.getUTCDay() % 6 !== 0)
        .map(iso)
        .filter((d) => !isBondHoliday(d));
      return [...bdays.slice(-2), ...bdays.slice(0, 1), ...bdays.filter((d) => Number(d.slice(8)) >= 15).slice(0, 2)];
    }),
  );
}

/** Q:准备金 13 周变化在过去 156 周的 13 周变化里的分位(满 156 周才判) */
function qAt(res: Point[], i: number): Omit<QRow, 'state'> | undefined {
  const { qWeeks: n, qHist: h } = LIQ;
  if (i - h < n) return undefined;
  const d = (j: number) => res[j].value - res[j - n].value;
  const d13 = d(i);
  const hist = Array.from({ length: h }, (_, k) => d(i - h + k));
  const pctl = (100 * hist.filter((x) => x < d13).length) / h;
  const raw: LiqState = pctl <= LIQ.qTight ? -1 : pctl >= LIQ.qLoose ? 1 : 0;

  return { raw, pctl, d13 };
}

/**
 * 新状态须连续 N 周相同才生效,否则沿用上一生效状态(第一周直接生效)。
 * 原型只给 P 加了;Q / G 不加时单周闪变很多(2018 起 Q 翻转 113 次 → 加后 56 次),长段紧的起止读不出来,2026-12-04 用户定三维都加
 */
function confirm(states: LiqState[], n = LIQ.confirm): LiqState[] {
  return states.reduce<{ out: LiqState[]; cand?: LiqState; run: number }>(
    (acc, s, i) => {
      const run = s === acc.cand ? acc.run + 1 : 1;
      acc.out.push(i === 0 || run >= n ? s : acc.out[i - 1]);
      return { out: acc.out, cand: s, run };
    },
    { out: [], run: 0 },
  ).out;
}

/** 三维逐周判定,一周一行(按准备金的周三);各维数据不够的周那一维留空 */
export function liquidityMarginal({ reserves, repo, sofr, iorb, y1, y10 }: LiqInputs): LiqRow[] {
  // G:SOFR−IORB(bp)只取两者都有的日子
  const iorbAt = new Map(iorb.map((p) => [p.date, p.value]));
  const spread = sofr.flatMap((p) => {
    const b = iorbAt.get(p.date);
    return b === undefined ? [] : [{ date: p.date, value: round4((p.value - b) * 100) }];
  });
  const sd = spread.map((p) => p.date);
  const special = specialDays(sofr.map((p) => p.date));
  const repoAt = new Map(repo.map((p) => [p.date, p.value]));

  const gAt = (w: string): Omit<GRow, 'state'> | undefined => {
    const i = lastAtOrBefore(sd, w);
    // 回购用量拉不到时不判:缺的天当 0 会让 G 只剩价差一条、静默判松
    if (i < LIQ.gMedian || !repo.length) return undefined;
    const last = spread.slice(i - LIQ.gDays + 1, i + 1);
    const ord = last.filter((p) => !special.has(p.date));
    // 没用量的日子源里写的是 0,缺行 = 回购序列滞后:当 0 会错误解除紧,这周 G 不判(确认只在有数据的周之间走)
    const srf = ord.filter((p) => p.date > LIQ.gSrf);
    if (srf.some((p) => !repoAt.has(p.date))) return undefined;
    const nUse = srf.filter((p) => repoAt.get(p.date)! >= LIQ.gUse).length;
    const med = median(spread.slice(i - LIQ.gMedian, i).map((p) => p.value));
    const mean = ord.reduce((s, p) => s + p.value, 0) / Math.max(1, ord.length);
    const dev = round4(mean - med);
    const raw: LiqState = nUse >= LIQ.gUseDays || dev > LIQ.gDev ? -1 : nUse === 0 && dev < 0 ? 1 : 0;

    return { raw, nUse, nOrd: ord.length, mean: round4(mean), median: med, dev };
  };

  // P:付鹏口径 = 1Y 定趋势,10Y−1Y 只作风味
  const y10At = new Map(y10.map((p) => [p.date, p.value]));
  const ys = y1.flatMap((p) => {
    const t = y10At.get(p.date);
    return t === undefined ? [] : [{ date: p.date, y1: p.value, y10: t }];
  });
  const yd = ys.map((p) => p.date);
  const pRaw = (w: string) => {
    const i = lastAtOrBefore(yd, w);
    if (i < LIQ.pDays) return undefined;
    const [a, b] = [ys[i - LIQ.pDays], ys[i]];
    const chg = round4((b.y1 - a.y1) * 100);
    const dsp = round4((b.y10 - b.y1 - (a.y10 - a.y1)) * 100);
    // 第二条「熊平早期」:1Y 没在降、10Y−1Y 收窄够多,1Y 还没走够半次加息时先亮
    const raw: LiqState = chg >= LIQ.pRate || (chg >= 0 && dsp <= -LIQ.pFlat) ? -1 : chg <= -LIQ.pRate ? 1 : 0;
    const flavor = raw ? (raw < 0 ? '熊' : '牛') + (dsp <= 0 ? '平' : '陡') : '';
    return { raw, chg, dsp, flavor };
  };

  const raw = reserves.map((r, i) => ({ date: r.date, q: qAt(reserves, i), g: gAt(r.date), p: pRaw(r.date) }));
  // 各维只在有数据的周之间确认(G 2019-04 才开始)
  const effective = (dim: Dim) => {
    const has = raw.filter((r) => r[dim]);
    const st = confirm(has.map((r) => r[dim]!.raw));
    return new Map(has.map((r, k) => [r.date, st[k]]));
  };
  const eff = { q: effective('q'), g: effective('g'), p: effective('p') };

  return raw.map((r) => {
    const q = r.q && { ...r.q, state: eff.q.get(r.date)! };
    const g = r.g && { ...r.g, state: eff.g.get(r.date)! };
    const p = r.p && { ...r.p, state: eff.p.get(r.date)! };
    const reds = [q, g, p].filter((x) => x?.state === -1).length;

    return { date: r.date, q, g, p, reds };
  });
}

/** 末尾连续相同的个数(含最后一个);空或最后一个是 undefined → 0 */
function runLength<T>(xs: (T | undefined)[]): number {
  const cur = xs[xs.length - 1];
  return cur === undefined ? 0 : xs.length - 1 - xs.findLastIndex((x) => x !== cur);
}

/** 最新一行起往回数,这一维状态连续相同几周(含最新一周) */
export function weeksInState(rows: LiqRow[], dim: Dim): number {
  return runLength(rows.map((r) => r[dim]?.state));
}

/**
 * 净分 = Q + P 的生效状态 + G 只计紧(三维等权,不拟合权重),−3 ~ +2。
 * G 只计紧(2026-12-07 用户定):准备金充裕时 SOFR 天然压在 IORB 下、回购用量为 0,G 判松不带信息
 * (2019-04 起 49% 的周判松)。改后各档 BTC 13 周后中位单调,秩相关(平均秩)0.21 → 0.27;G 由紧恢复照样 −1 → 0,
 * 只丢「平 → 松」那一步。G 色带与三维表照旧显示松。
 * ⚠️ 不是全面更好(Codex 复核):2019 ~ 2021 灌水期 G 松确实对应 BTC 上涨,旧口径更好;2022 起新口径更好。
 *    取舍是押「缩表 / 钱不富余」的环境更有代表性
 * ⚠️ 不等于双红:Q、G 紧而 P 松(降息 + 缩表,2025-09-17 ~ 10-08)净分只有 −1,双红要另外看
 */
export function netScore(r: LiqRow): number {
  return (r.q?.state ?? 0) + Math.min(r.g?.state ?? 0, 0) + (r.p?.state ?? 0);
}

export function weeksInNet(rows: LiqRow[]): number {
  return runLength(rows.map(netScore));
}

const DIMS: Dim[] = ['q', 'g', 'p'];

export type LastChange = { date: string; changes: { dim: Dim; from: LiqState; to: LiqState }[] };

/**
 * 最近一次生效状态变化:哪周、哪几维、从什么变成什么。看「这一棒是谁变的」:
 * Q 紧后回到平,变的仍是 Q。上一周没数据(undefined)不算变化
 */
export function lastChange(rows: LiqRow[]): LastChange | undefined {
  const diff = (i: number) =>
    DIMS.flatMap((dim) => {
      const from = rows[i - 1]?.[dim]?.state;
      const to = rows[i][dim]?.state;
      return from === undefined || to === undefined || from === to ? [] : [{ dim, from, to }];
    });
  const i = rows.findLastIndex((_, k) => diff(k).length > 0);

  return i < 0 ? undefined : { date: rows[i].date, changes: diff(i) };
}

export type ScoreStat = { weeks: number; segs: number; median: number; pDown: number };

/**
 * 各净分档之后 N 周的价格表现(中位涨跌、跌超 10% 的比例)。周三的判定周四傍晚才知道 → 从周五收盘算起。
 * ponytail: 入场固定周三 +2 天。假日周 H.4.1 可能推迟到下周一(如 2025-12-24 那周 12-29 才发),这些周有几天前视;
 * 个别周、影响可忽略,要精确就按准备金实际发布日之后的下一个收盘入场
 * 只用已走完 N 周的历史行;segs = 连续同分的段数(相邻周的窗口重叠,独立样本看段数,不看周数)。
 * 从 2018 起算(同报警分位的 PCTL_SINCE):更早只有 Q / P 两维(G 2019-04 才开始,之前也只有两维),口径不同
 */
export function scoreHistory(
  rows: LiqRow[],
  prices: Point[],
  weeks = 13,
  since = '2018-01-01',
): Map<number, ScoreStat> {
  const dates = prices.map((p) => p.date);
  const px = (d: string) => prices[lastAtOrBefore(dates, d)]?.value;
  const shift = (d: string, days: number) => iso(new Date(Date.parse(d) + days * 86_400_000));
  const last = dates[dates.length - 1] ?? '';
  const scored = rows
    .filter((r) => r.date >= since && (r.q || r.g || r.p))
    .map((r) => ({ score: netScore(r), date: r.date }));
  const done = scored.filter((r) => shift(r.date, 2 + 7 * weeks) <= last && px(shift(r.date, 2)));

  return new Map(
    [-3, -2, -1, 0, 1, 2].map((score) => {
      const rets = done
        .filter((r) => r.score === score)
        .map((r) => px(shift(r.date, 2 + 7 * weeks)) / px(shift(r.date, 2)) - 1);
      const segs = done.filter((r, i) => r.score === score && done[i - 1]?.score !== score).length;
      const stat = {
        weeks: scored.filter((r) => r.score === score).length,
        segs,
        median: rets.length ? median(rets) : Number.NaN,
        pDown: rets.length ? rets.filter((x) => x < -0.1).length / rets.length : Number.NaN,
      };
      return [score, stat];
    }),
  );
}

// ── 指标定义:每维一条色带(背景,紧红 / 平灰 / 松绿)+ 依据数字的线。
// 源线 = 准备金(周三),其余腿是序列参数;固定日线算,周三的判定铺到之后各营业日(只为看图,判定本身仍按周)

const BAND_OPACITY = 0.35;
const FLAT = '#a3a3a3';
const BAND: PlotClass[] = [
  { title: '紧', color: SIGNED_DOWN, opacity: BAND_OPACITY },
  { title: '平', color: FLAT, opacity: 0.15 },
  { title: '松', color: SIGNED_UP, opacity: BAND_OPACITY },
];
function classOf(s: LiqState) {
  return s + 1;
}

const SERIES_INPUTS = {
  repo: { kind: 'series', title: '回购用量', default: 'repoUsage' },
  sofr: { kind: 'series', title: 'SOFR', default: 'sofr' },
  iorb: { kind: 'series', title: 'IORB', default: 'iorb' },
  y1: { kind: 'series', title: '美债 1Y', default: 'ust1y' },
  y10: { kind: 'series', title: '美债 10Y', default: 'dgs10' },
} as const;

function dated(p: LinePoint[] = []) {
  return p.map((x) => ({ date: x.time, value: x.value }));
}

/** 周三的判定铺到 [周三, 下一个周三) 的营业日(日期取自 SOFR) */
function spread(rows: LiqRow[], days: string[], pick: (r: LiqRow) => number | undefined): LinePoint[] {
  const weeks = rows.map((r) => r.date);
  return days.flatMap((d) => {
    const i = lastAtOrBefore(weeks, d);
    const v = i < 0 ? undefined : pick(rows[i]);
    return v === undefined ? [] : [{ time: d, value: v }];
  });
}

function weekly(rows: LiqRow[], pick: (r: LiqRow) => number | undefined): LinePoint[] {
  return rows.flatMap((r) => {
    const v = pick(r);
    return v === undefined ? [] : [{ time: r.date, value: v }];
  });
}

function liqDef(
  label: string,
  plots: CloseDef['plots'],
  out: (rows: LiqRow[], days: string[]) => LinePoint[][],
): CloseDef {
  return {
    label,
    title: () => label,
    place: 'pane',
    timeframe: 'D',
    inputs: SERIES_INPUTS,
    plots,
    compute: (pts, _i, { series }) => {
      const rows = liquidityMarginal({
        reserves: dated(pts),
        repo: dated(series.repo),
        sofr: dated(series.sofr),
        iorb: dated(series.iorb),
        y1: dated(series.y1),
        y10: dated(series.y10),
      });
      return out(
        rows,
        (series.sofr ?? []).map((p) => p.time),
      );
    },
  };
}

// 每维两样色带:底部细带 = 本周原始信号,整格背景 = 2 周确认后的生效状态(分开显示)。
// 同一格里排前面的画在上层:线压在细带上,细带压在背景上
function bands(title: string): PlotSpec[] {
  return [
    {
      key: 'raw',
      title: `${title} 本周原始`,
      color: SIGNED_DOWN,
      kind: 'background',
      strip: true,
      classes: BAND.map((c) => ({ ...c, title: `原始 ${c.title}`, opacity: 0.9 })),
    },
    { key: 'band', title: `${title} 生效`, color: SIGNED_DOWN, kind: 'background', classes: BAND },
  ];
}
function bandPoints(rows: LiqRow[], days: string[], dim: Dim): LinePoint[][] {
  return [
    spread(rows, days, (r) => r[dim] && classOf(r[dim].raw)),
    spread(rows, days, (r) => r[dim] && classOf(r[dim].state)),
  ];
}

export const LIQ_Q = liqDef(
  '流动性 Q 水量',
  () => [
    { key: 'd13', title: '13 周 Δ准备金', color: '#3b82f6', kind: 'line', linewidth: 2, priceLabel: true },
    ...bands('Q'),
  ],
  (rows, days) => [weekly(rows, (r) => r.q?.d13), ...bandPoints(rows, days, 'q')],
);

export const LIQ_G = liqDef(
  '流动性 G 分布',
  () => [
    {
      key: 'mean',
      title: 'SOFR−IORB 近 10 日普通日均值',
      color: '#a855f7',
      kind: 'line',
      linewidth: 2,
      priceLabel: true,
    },
    { key: 'median', title: '中枢(前 250 日中位数)', color: '#737373', kind: 'line', priceLabel: true },
    ...bands('G'),
  ],
  (rows, days) => [weekly(rows, (r) => r.g?.mean), weekly(rows, (r) => r.g?.median), ...bandPoints(rows, days, 'g')],
);

export const LIQ_P = liqDef(
  '流动性 P 水温',
  () => [
    { key: 'chg', title: '1Y 20 日变化', color: '#f59e0b', kind: 'line', linewidth: 2, priceLabel: true },
    { key: 'dsp', title: '10Y−1Y 20 日变化', color: '#14b8a6', kind: 'line' },
    ...bands('P'),
  ],
  (rows, days) => [weekly(rows, (r) => r.p?.chg), weekly(rows, (r) => r.p?.dsp), ...bandPoints(rows, days, 'p')],
);

// 净分历史:-3 三维紧 … +2 Q、P 松(G 只计紧),只在周三出点
export const LIQ_NET = liqDef(
  '流动性净分',
  () => [
    {
      key: 'net',
      title: '净分(Q + P + G 只计紧)',
      color: '#737373',
      kind: 'line',
      linewidth: 2,
      priceLabel: true,
      refLines: [{ price: 0, title: '中性' }],
    },
  ],
  (rows) => [weekly(rows, (r) => (r.q || r.g || r.p ? netScore(r) : undefined))],
);
