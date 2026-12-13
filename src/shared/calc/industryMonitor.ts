// 「产业监控」v4(看板 AI › 产业 首块):资金阶段 + 颜色标签 + 综合分 0–100 + 维度卡 + 历史图。规格:用户 2026-12-13 定稿的 v4
// (设计经 Codex 两轮审查)。服务端每次请求用本模块算整份快照(含逐季回放)随 /api/regime 发出,前端只显示 —— 一处算,读数一致。
//
// 原则(用户定):capex 由自有经营现金流支付时,看「投得多不多、现金流够不够」;依赖外部资金后,「能不能挣回来」权重才变高 →
// 回报风险得分 = 30 × d × r,d = 外部依赖系数;不换权重表,且保证单调:其他不变时,借钱增加或 capex 增加(OCF 不变)总分都不降。
// 颜色只是资金与回报的**状态标签**,整体风险看综合分(同踩踏:阶段 + 压力分)。
// 用户已接受:回报很好时,综合分不反映融资规模(只有阶段标签变化),再融资脆弱性由 CDS 反映。
//
// ⚠️ 只有一个周期,没法回测;阈值与系数(10% / 5% / 100% / 90% / 30% / 0.2 / 1%~3% / 各线性端点 / 15 天 / 5 个美债营业日 / 10 天)
// 为 AI 拟定、用户认可的初始值,属观测不是信号。整体 ROIC − WACC 的 8pp 出自中金 2026-11-09 研报。
// ⚠️ 历史用最新申报(含重述)的数值、按**首次申报日**排时间重建,不等于当时可见的历史,只作监控、不作回测。
import { calQuarter } from './calQuarter';
import { weekdaysBetween } from './freshness';
import { isBondHoliday } from './bondHolidays';

export type Point = { date: string; value: number };
/** 季频点:date = 财季期末,availableAt = 首次覆盖该期的定期申报日(生效日) */
export type Dated = Point & { availableAt: string };

/** 五家合计(或单家)一个日历季度的 TTM 读数;金额百万美元,IC = 期末投入资本,wacc 为 % */
export type FundRow = {
  q: string;
  availableAt: string;
  capex?: number;
  ocf?: number;
  debtFin?: number;
  nopat?: number;
  ic?: number;
  wacc?: number;
};
export type MemberRow = { q: string; capex?: number; ocf?: number; debtFin?: number };

export type MonitorInputs = {
  /** 五家合计,按日历季度,升序 */
  fund: FundRow[];
  /** 单家(最弱成员用),键 = ticker */
  members: Record<string, MemberRow[]>;
  nvdaGm: Dated[];
  nvdaRev: Dated[];
  muGm: Dated[];
  muRev: Dated[];
  /** CDS 实际报价(bp):orclCds = Oracle,bigCds = 四家巨头各一条 */
  orclCds: Point[];
  bigCds: Point[][];
  copper: Point[];
  silverGold: Point[];
  smh: Point[];
};

export const MAIN_THEME = '主线:AI(上半场起点 2022-11 ChatGPT)';
export const HISTORY_START = '2023-01-01';

const DAY = 86_400_000;
// 季频读数生效后超过这么久没新季 = 源停了,当缺数
const QUARTER_MAX_AGE_DAYS = 200;
// 市场定价:缺数时沿用最近一点,最多隔 5 个工作日(weekdaysBetween 不含两端,中间最多 4 个)
const MARKET_MAX_WEEKDAYS = 5;
const CONFIRM_N = 3;
const MA_DAYS = 125;
// 「均线拐头向下」= 今天的 125 日均线低于 20 个交易日前
const MA_SLOPE_DAYS = 20;
// CDS 事件驱动(§6.1)
const CDS_QUOTE_MAX_AGE = 15; // 参与中位数的实际报价最老多少天
// 平滑值 / 均值 / 成分在最后一次报价(事件)后最多沿用几个**美债营业日**(工作日去掉 SIFMA 债市休市日,shared/calc/bondHolidays):
// DTCC 的 CDS 成交稀,碰上假日常断 7~8 个日历日,按日历日会在覆盖率上闪断(用户 2026-12-13 定改营业日)
const CDS_CARRY_BIZ_DAYS = 5;
const CDS_CONFIRM_SPAN = 10; // 颜色确认要求最近 3 个报价跨度不超过几天

function clamp(v: number, lo: number, hi: number) {
  return Math.min(Math.max(v, lo), hi);
}
/** 分段线性:from 给 0、to 给满分 pts */
export function lin(v: number, from: number, to: number, pts: number) {
  return clamp(((v - from) / (to - from)) * pts, 0, pts);
}
function daysBetween(a: string, b: string) {
  return (Date.parse(b) - Date.parse(a)) / DAY;
}
/** (from, to] 之间的美债营业日数(含 to、不含 from) */
export function bondBizDaysAfter(from: string, to: string): number {
  const n = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY));
  return Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(from) + (i + 1) * DAY).toISOString().slice(0, 10),
  ).filter((d) => {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    return dow !== 0 && dow !== 6 && !isBondHoliday(d);
  }).length;
}
function cdsFresh(last: string, date: string) {
  return bondBizDaysAfter(last, date) <= CDS_CARRY_BIZ_DAYS;
}

function median(xs: number[]): number {
  const s = xs.toSorted((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** 2026Q3 往前 / 往后 n 季 */
export function shiftQ(q: string, n: number): string {
  const i = Number(q.slice(0, 4)) * 4 + Number(q[5]) - 1 + n;
  return `${Math.floor(i / 4)}Q${(i % 4) + 1}`;
}

/** 0 正常 · 1 黄 · 2 红 */
export type Level = 0 | 1 | 2;

function bandsUp(v: number, yellow: number, red: number): Level {
  return v > red ? 2 : v >= yellow ? 1 : 0;
}

/**
 * 档位确认(相对当前已确认档位,§6):最近 3 个原始档位都高于当前 → 升到三者都满足的最高档(三者最小值);
 * 都低于当前 → 降到三者都满足的最低档(三者最大值);否则保持。不足 3 个 → 保持。
 */
export function confirmStep(current: Level, last3: Level[]): Level {
  if (last3.length < CONFIRM_N) return current;
  if (last3.every((l) => l > current)) return Math.min(...last3) as Level;
  if (last3.every((l) => l < current)) return Math.max(...last3) as Level;
  return current;
}

// ───────────────────────── 季频:资金阶段、颜色、资金压力、回报风险 ─────────────────────────

export type Funding = 'pending' | 'self' | 'pressure';
export const FUNDING_TEXT: Record<Funding, string> = { pending: '待确认', self: '自筹期', pressure: '融资压力期' };
export type Color = 'green' | 'yellow' | 'orange' | 'red' | 'pending';

export type WmReason = '分母不适用' | '源数据缺失' | '投入资本增速 ≤ 1%';

/** 一季的派生量(都用未四舍五入值;比例为小数)。原始输入也带上,回放表要能审计 */
export type QuarterEval = {
  q: string;
  availableAt: string;
  capex?: number;
  ocf?: number;
  debtFin?: number;
  nopat?: number;
  ic?: number;
  wacc?: number;
  /** 资金阶段两项输入都有效;回报项可用(整体与 d 都算得出) */
  fundingValid: boolean;
  returnValid: boolean;
  capexOcf?: number; // OCF ≤ 0 且 capex > 0 → Infinity
  debtRatio?: number;
  fcf?: number;
  fcfPrev?: number;
  /** TTM FCF 同比(小数);当前 ≤ 0 或去年 ≤ 0 时不可比,见 fcfNote */
  fcfYoy?: number;
  capexYoy?: number;
  e?: number;
  d?: number;
  overallSpread?: number; // pp
  margSpread?: number; // pp;数据齐就算(参与度 0 时也显示,只是不进 r)
  wm: number;
  /** 投入资本同比增速(小数);分母不适用 / 缺数时没有 */
  icGrowth?: number;
  /** w_m = 0 的原因(w_m > 0 时不填,部分参与看 icGrowth) */
  wmReason?: WmReason;
  debtCount: number;
  exitCount: number;
  funding: Funding;
  color: Color;
  capexPts?: number;
  fcfPts?: number;
  fcfNote?: string;
  returnPts?: number;
  r?: number;
};

function ratioCapexOcf(r: { capex?: number; ocf?: number } | undefined): number | undefined {
  if (!r || r.capex === undefined || r.ocf === undefined) return undefined;
  if (r.ocf > 0) return r.capex / r.ocf;
  return r.capex > 0 ? Number.POSITIVE_INFINITY : undefined;
}

/** 外部依赖 e = max(净债务融资, capex − OCF, 0) ÷ OCF;OCF ≤ 0 → 无穷大(先判 OCF,不要求净融资有值) */
export function externalDependence(
  r: { capex?: number; ocf?: number; debtFin?: number } | undefined,
): number | undefined {
  if (!r || r.ocf === undefined) return undefined;
  if (r.ocf <= 0) return Number.POSITIVE_INFINITY;
  if (r.capex === undefined || r.debtFin === undefined) return undefined;
  return Math.max(r.debtFin, r.capex - r.ocf, 0) / r.ocf;
}

/** d = 0.2 + 0.8 × clamp(min(e_t, e_{t−1}) ÷ 30%, 0, 1);任一季缺用另一季,都缺 → undefined */
export function dependenceFactor(eNow: number | undefined, ePrev: number | undefined): number | undefined {
  const es = [eNow, ePrev].filter((x) => x !== undefined);
  if (!es.length) return undefined;
  return 0.2 + 0.8 * clamp(Math.min(...es) / 0.3, 0, 1);
}

/**
 * 边际参与度 w_m:g = IC 同比增量 ÷ 上年同季 IC;上年 IC ≤ 0 或增量 ≤ 0 → 0(分母不适用);
 * 0 < g ≤ 1% → 0(投入资本增速 ≤ 1%,数据是齐的);1%~3% 线性过渡
 */
export function marginalWeight(
  ic: number | undefined,
  icPrev: number | undefined,
): { wm: number; g?: number; reason?: WmReason } {
  if (ic === undefined || icPrev === undefined) return { wm: 0, reason: '源数据缺失' };
  const delta = ic - icPrev;
  if (icPrev <= 0 || delta <= 0) return { wm: 0, reason: '分母不适用' };
  const g = delta / icPrev;
  const wm = clamp((g - 0.01) / 0.02, 0, 1);
  return wm > 0 ? { wm, g } : { wm: 0, g, reason: '投入资本增速 ≤ 1%' };
}

/** 风险比例 r = (25·w_m·r_m + 20·r_o) ÷ (25·w_m + 20) */
export function riskRatio(overallSpread: number, margSpread: number | undefined, wm: number): number {
  const ro = lin(overallSpread, 8, 0, 1);
  const rm = margSpread === undefined ? 0 : lin(margSpread, 5, -5, 1);
  return (25 * wm * rm + 20 * ro) / (25 * wm + 20);
}

/** 资金压力 · capex ÷ OCF(20):40% → 0,100% → 满;OCF ≤ 0 → 满 */
export function capexPoints(x: number) {
  return Number.isFinite(x) ? lin(x, 0.4, 1, 20) : 20;
}
/** 卡片颜色(同 v1):边际 ROIC − WACC ≥ +1 正常、−1 ≤ x < +1 黄、< −1 红;整体 ≥ 8 正常、0 ≤ x < 8 黄、< 0 红 */
export function margLevel(v: number): Level {
  return v >= 1 ? 0 : v >= -1 ? 1 : 2;
}
export function overallLevel(v: number): Level {
  return v >= 8 ? 0 : v >= 0 ? 1 : 2;
}
export function capexLevel(x: number): Level {
  return x >= 0.9 ? 2 : x >= 0.6 ? 1 : 0;
}

/** 资金压力 · TTM FCF 同比(10);去年同季缺数 → 缺数 */
export function fcfYoyScore(
  cur: number | undefined,
  prev: number | undefined,
): { pts: number; level: Level; yoy?: number; note?: string } | undefined {
  if (cur === undefined || prev === undefined) return undefined;
  if (cur <= 0) return { pts: 10, level: 2, note: 'TTM FCF ≤ 0' };
  if (prev <= 0) return { pts: 0, level: 0, note: '转正 / 同比不可比' };
  const yoy = cur / prev - 1;
  return { pts: lin(yoy, 0, -0.5, 10), level: yoy >= -0.1 ? 0 : yoy >= -0.3 ? 1 : 2, yoy };
}

/** 逐季:派生量 → 资金阶段状态机(从数据起点滚动预热)→ 颜色 → 资金压力 / 回报风险得分 */
export function evaluateQuarters(fund: FundRow[]): QuarterEval[] {
  if (!fund.length) return [];
  const byQ = new Map(fund.map((r) => [r.q, r]));
  const first = fund[0].q;
  const last = fund.at(-1)!.q;
  // 连续的日历季度序列(缺季也占一格,让「连续 N 季」被缺季打断)
  const span = Number(last.slice(0, 4)) * 4 + Number(last[5]) - (Number(first.slice(0, 4)) * 4 + Number(first[5]));
  const quarters = Array.from({ length: span + 1 }, (_, i) => shiftQ(first, i));

  return quarters.reduce<QuarterEval[]>((acc, q) => {
    const prevEval = acc.at(-1);
    const row = byQ.get(q);
    const capexOcf = ratioCapexOcf(row);
    const debtRatio =
      row?.debtFin !== undefined && row.capex !== undefined && row.capex > 0 ? row.debtFin / row.capex : undefined;
    const valid = capexOcf !== undefined && debtRatio !== undefined;

    // ── 资金阶段(§2):进入 = capex ÷ OCF ≥ 100% 或净债务融资 ÷ capex ≥ 10% 连续 2 季;
    //    退出 = capex ÷ OCF < 100% 且净债务融资 ÷ capex < 5% 连续 2 季;其余沿用;缺数季沿用阶段、计数清零
    const prevFunding = prevEval?.funding ?? 'pending';
    const debtCount = valid && debtRatio >= 0.1 ? (prevEval?.debtCount ?? 0) + 1 : 0;
    const exitCount = valid && capexOcf < 1 && debtRatio < 0.05 ? (prevEval?.exitCount ?? 0) + 1 : 0;
    const funding: Funding = !valid
      ? prevFunding
      : capexOcf >= 1 || debtCount >= 2
        ? 'pressure'
        : exitCount >= 2
          ? 'self'
          : prevFunding;

    // ── 回报(§4.2)
    const yearAgo = byQ.get(shiftQ(q, -4));
    const roic = row?.nopat !== undefined && row.ic ? (row.nopat / row.ic) * 100 : undefined;
    const overallSpread = roic !== undefined && row?.wacc !== undefined ? roic - row.wacc : undefined;
    const mw = marginalWeight(row?.ic, yearAgo?.ic);
    // 边际:当季 ΔNOPAT ÷ ΔIC,不得沿用上一季;增量 > 0 且两季 NOPAT 都有才算
    const margRoic =
      mw.g !== undefined && row?.nopat !== undefined && yearAgo?.nopat !== undefined
        ? ((row.nopat - yearAgo.nopat) / (row.ic! - yearAgo.ic!)) * 100
        : undefined;
    const margSpread = margRoic !== undefined && row?.wacc !== undefined ? margRoic - row.wacc : undefined;
    // 边际差算不出(NOPAT / WACC 缺)→ 参与度 0、源数据缺失
    const wm = margSpread === undefined ? 0 : mw.wm;
    const wmReason: WmReason | undefined =
      wm > 0 ? undefined : margSpread === undefined && mw.g !== undefined ? '源数据缺失' : mw.reason;
    const e = externalDependence(row);
    const d = dependenceFactor(e, externalDependence(byQ.get(shiftQ(q, -1))));
    const r = overallSpread !== undefined ? riskRatio(overallSpread, wm > 0 ? margSpread : undefined, wm) : undefined;

    // ── 颜色(§3):整体 < 0 红;整体缺 / 阶段待确认 → 待确认;自筹期按 capex ÷ OCF 90% 分绿黄;
    //    融资压力期边际 − WACC ≥ +1pp 黄、否则橙(边际不可判定也橙,原因另标)
    const color: Color =
      overallSpread === undefined
        ? 'pending'
        : overallSpread < 0
          ? 'red'
          : funding === 'pending'
            ? 'pending'
            : funding === 'self'
              ? capexOcf !== undefined && capexOcf < 0.9
                ? 'green'
                : 'yellow'
              : wm > 0 && margSpread !== undefined && margSpread >= 1
                ? 'yellow'
                : 'orange';

    const fcf = row?.ocf !== undefined && row.capex !== undefined ? row.ocf - row.capex : undefined;
    const fcfPrev = yearAgo?.ocf !== undefined && yearAgo.capex !== undefined ? yearAgo.ocf - yearAgo.capex : undefined;
    const fs = fcfYoyScore(fcf, fcfPrev);

    acc.push({
      q,
      availableAt: row?.availableAt ?? '',
      capex: row?.capex,
      ocf: row?.ocf,
      debtFin: row?.debtFin,
      nopat: row?.nopat,
      ic: row?.ic,
      wacc: row?.wacc,
      fundingValid: valid,
      returnValid: overallSpread !== undefined && d !== undefined,
      capexOcf,
      debtRatio,
      fcf,
      fcfPrev,
      fcfYoy: fs?.yoy,
      capexYoy: row?.capex !== undefined && yearAgo?.capex ? row.capex / yearAgo.capex - 1 : undefined,
      e,
      d,
      overallSpread,
      margSpread,
      wm,
      icGrowth: mw.g,
      wmReason,
      debtCount,
      exitCount,
      funding,
      color,
      capexPts: capexOcf === undefined ? undefined : capexPoints(capexOcf),
      fcfPts: fs?.pts,
      fcfNote: fs?.note,
      returnPts: r !== undefined && d !== undefined ? 30 * d * r : undefined,
      r,
    });
    return acc;
  }, []);
}

// ───────────────────────── 上游(季频,生效日 = 首次申报) ─────────────────────────

export type State = { date: string; value: number; level: Level; pts: number; availableAt?: string };

/**
 * 毛利率:比近 4 季高点(当前季及之前 3 个日历季度内的最大值,缺季少算)低多少 pp。
 * 低 < 3 正常;≥ 3 黄;连续 2 个相邻日历季度都低 ≥ 8 红。分数 0pp → 0、10pp → 满。
 */
function gmStates(pts: Dated[], max: number): State[] {
  const byQ = new Map(pts.map((p) => [calQuarter(p.date), p.value]));
  const drop = (q: string) => {
    const v = byQ.get(q);
    if (v === undefined) return undefined;
    const window = [0, 1, 2, 3].map((i) => byQ.get(shiftQ(q, -i))).filter((x) => x !== undefined);
    return Math.max(...window) - v;
  };
  return pts.map((p) => {
    const q = calQuarter(p.date);
    const dNow = drop(q)!;
    const dPrev = drop(shiftQ(q, -1));
    const level: Level = dNow >= 8 && dPrev !== undefined && dPrev >= 8 ? 2 : dNow >= 3 ? 1 : 0;
    return { date: p.date, value: dNow, level, pts: lin(dNow, 0, 10, max), availableAt: p.availableAt };
  });
}

/** 营收同比:红 = 同比 < 0;黄 = 连续 2 个相邻日历季度回落;分数按档(正常 0、黄一半、红满分) */
function revStates(pts: Dated[], max: number): State[] {
  const byQ = new Map(pts.map((p) => [calQuarter(p.date), p.value]));
  return pts.map((p) => {
    const q = calQuarter(p.date);
    const [a, b] = [byQ.get(shiftQ(q, -1)), byQ.get(shiftQ(q, -2))];
    const easing2 = a !== undefined && b !== undefined && p.value < a && a < b;
    const level: Level = p.value < 0 ? 2 : easing2 ? 1 : 0;
    return { date: p.date, value: p.value, level, pts: (max * level) / 2, availableAt: p.availableAt };
  });
}

// ───────────────────────── 日频:CDS(事件驱动)、市场定价 ─────────────────────────

export type CdsEvent = { date: string; smooth: number; level: Level };

/**
 * 单个名字的事件序列:每个实际报价日一项,只在有新报价时重算(不随窗口滑动):
 * 平滑值 = 最近 3 个、15 天内的实际报价中位数(不足 3 个用现有的);
 * 颜色 = 最近 3 个报价跨度 ≤ 10 天时按 confirmStep 相对当前档位升降,否则保持
 */
export function cdsEvents(quotes: Point[], yellow: number, red: number): CdsEvent[] {
  return quotes.reduce<CdsEvent[]>((acc, p, i) => {
    const recent = quotes
      .slice(0, i + 1)
      .filter((x) => daysBetween(x.date, p.date) <= CDS_QUOTE_MAX_AGE)
      .slice(-CONFIRM_N);
    const last3 = quotes.slice(Math.max(0, i - CONFIRM_N + 1), i + 1);
    const spanOk = last3.length === CONFIRM_N && daysBetween(last3[0].date, p.date) <= CDS_CONFIRM_SPAN;
    const cur = acc.at(-1)?.level ?? 0;
    const level = spanOk
      ? confirmStep(
          cur,
          last3.map((x) => bandsUp(x.value, yellow, red)),
        )
      : cur;
    acc.push({ date: p.date, smooth: median(recent.map((x) => x.value)), level });
    return acc;
  }, []);
}

/**
 * 四家均值的事件序列:任一成分出现新报价 = 一次事件;事件日各成分取各自 5 个美债营业日内的最新平滑值(逐成分查年龄),≥ 3 家才出值;
 * 颜色确认数的是**事件次数**(最近 3 次事件),不是日历天
 */
export function meanEvents(components: Point[][], yellow: number, red: number): CdsEvent[] {
  const evs = components.map((c) => cdsEvents(c, yellow, red));
  const dates = [...new Set(components.flatMap((c) => c.map((p) => p.date)))].toSorted();
  const values = dates.flatMap((d) => {
    const fresh = evs
      .map((es) => es.findLast((x) => x.date <= d))
      .filter((x) => x !== undefined && cdsFresh(x.date, d));
    return fresh.length >= 3 ? [{ date: d, smooth: fresh.reduce((s, x) => s + x!.smooth, 0) / fresh.length }] : [];
  });
  return values.reduce<CdsEvent[]>((acc, v, i) => {
    const last3 = values.slice(Math.max(0, i - CONFIRM_N + 1), i + 1).map((x) => bandsUp(x.smooth, yellow, red));
    acc.push({ ...v, level: confirmStep(acc.at(-1)?.level ?? 0, last3) });
    return acc;
  }, []);
}

/** CDS 某天的读数:最后一次事件后最多沿用 5 个美债营业日,之后缺数(灰) */
export function cdsAt(events: CdsEvent[], date: string, from: number, to: number, max: number): State | undefined {
  const hit = events.findLast((x) => x.date <= date);
  if (!hit || !cdsFresh(hit.date, date)) return undefined;
  return { date: hit.date, value: hit.smooth, level: hit.level, pts: lin(hit.smooth, from, to, max) };
}

/**
 * 市场定价:偏离度 = 价格 ÷ 125 日均线 − 1。分数 = 最近 3 个交易日偏离度中位数(≥ 0 → 0、−10% → 满)。
 * 原始档位:正常(≥ 均线)/ 黄(跌破)/ 红(跌破且 125 日均线 < 20 个交易日前);确认相对当前档位(confirmStep)。
 */
export function marketStates(pts: Point[], max: number): State[] {
  const ma = pts.map((_, i) =>
    i + 1 >= MA_DAYS ? pts.slice(i + 1 - MA_DAYS, i + 1).reduce((s, x) => s + x.value, 0) / MA_DAYS : Number.NaN,
  );
  const rows = pts.flatMap((p, i) => (Number.isFinite(ma[i]) ? [{ p, i, dev: p.value / ma[i] - 1 }] : []));
  const raw: Level[] = rows.map((r) =>
    r.dev >= 0 ? 0 : r.i >= MA_SLOPE_DAYS && ma[r.i] < ma[r.i - MA_SLOPE_DAYS] ? 2 : 1,
  );

  return rows.reduce<State[]>((acc, r, j) => {
    const level = confirmStep(acc.at(-1)?.level ?? 0, raw.slice(Math.max(0, j - CONFIRM_N + 1), j + 1));
    const med = median(rows.slice(Math.max(0, j - CONFIRM_N + 1), j + 1).map((x) => x.dev));
    acc.push({ date: r.p.date, value: r.dev * 100, level, pts: lin(med, 0, -0.1, max) });
    return acc;
  }, []);
}

// ───────────────────────── 汇总 ─────────────────────────

export type DimKey = 'funding' | 'return' | 'cds' | 'upstream' | 'market';
export const DIMS: Record<DimKey, { title: string; max: number }> = {
  funding: { title: '资金压力', max: 30 },
  return: { title: '回报风险', max: 30 },
  cds: { title: '融资定价(CDS)', max: 15 },
  upstream: { title: '上游', max: 15 },
  market: { title: '市场定价', max: 10 },
};

const MKT = 10 / 3;
export type ItemKey =
  | 'capexOcf'
  | 'fcfYoy'
  | 'return'
  | 'orclCds'
  | 'bigCds'
  | 'nvdaGm'
  | 'nvdaRev'
  | 'muGm'
  | 'muRev'
  | 'copper'
  | 'silverGold'
  | 'smh';
export const ITEM_DIM: Record<ItemKey, DimKey> = {
  capexOcf: 'funding',
  fcfYoy: 'funding',
  return: 'return',
  orclCds: 'cds',
  bigCds: 'cds',
  nvdaGm: 'upstream',
  nvdaRev: 'upstream',
  muGm: 'upstream',
  muRev: 'upstream',
  copper: 'market',
  silverGold: 'market',
  smh: 'market',
};
export const ITEM_MAX: Record<ItemKey, number> = {
  capexOcf: 20,
  fcfYoy: 10,
  return: 30,
  orclCds: 10,
  bigCds: 5,
  nvdaGm: 4,
  nvdaRev: 4,
  muGm: 3.5,
  muRev: 3.5,
  copper: MKT,
  silverGold: MKT,
  smh: MKT,
};

export type Score = {
  total: number;
  coverage: number;
  byDim: Record<DimKey, { pts: number; max: number }>;
  top: DimKey[];
};

/** S = 100 × Σ得分 ÷ Σ可用项满分;回报项可用时分母固定 30(d 只乘在得分上) */
export function scoreOf(pts: Partial<Record<ItemKey, number>>): Score {
  const keys = (Object.keys(ITEM_MAX) as ItemKey[]).filter((k) => pts[k] !== undefined);
  const coverage = keys.reduce((s, k) => s + ITEM_MAX[k], 0);
  const total = keys.reduce((s, k) => s + pts[k]!, 0);
  const byDim = Object.fromEntries(
    (Object.keys(DIMS) as DimKey[]).map((dim) => {
      const ks = keys.filter((k) => ITEM_DIM[k] === dim);
      return [dim, { pts: ks.reduce((s, k) => s + pts[k]!, 0), max: ks.reduce((s, k) => s + ITEM_MAX[k], 0) }];
    }),
  ) as Score['byDim'];
  const top = (Object.keys(DIMS) as DimKey[])
    .filter((d) => byDim[d].pts > 0)
    .toSorted((a, b) => byDim[b].pts - byDim[a].pts)
    .slice(0, 2);
  return { total: coverage ? (total / coverage) * 100 : Number.NaN, coverage, byDim, top };
}

/** 按生效日取某天能看到的最新一季(超过 200 天当缺数) */
function quarterAt(qs: QuarterEval[], date: string): QuarterEval | undefined {
  const hit = qs.filter((x) => x.availableAt && x.availableAt <= date).at(-1);
  return hit && daysBetween(hit.availableAt, date) <= QUARTER_MAX_AGE_DAYS ? hit : undefined;
}
function datedAt(states: State[], date: string): State | undefined {
  const hit = states.filter((s) => s.availableAt && s.availableAt <= date).at(-1);
  return hit && daysBetween(hit.availableAt!, date) <= QUARTER_MAX_AGE_DAYS ? hit : undefined;
}
function marketAt(states: State[], date: string): State | undefined {
  const hit = states.findLast((s) => s.date <= date);
  return hit && weekdaysBetween(hit.date, date) < MARKET_MAX_WEEKDAYS ? hit : undefined;
}

type Prepared = {
  quarters: QuarterEval[];
  up: Record<'nvdaGm' | 'nvdaRev' | 'muGm' | 'muRev', State[]>;
  orcl: CdsEvent[];
  big: CdsEvent[];
  mkt: Record<'copper' | 'silverGold' | 'smh', State[]>;
};

function prepare(inp: MonitorInputs): Prepared {
  return {
    quarters: evaluateQuarters(inp.fund),
    up: {
      nvdaGm: gmStates(inp.nvdaGm, 4),
      nvdaRev: revStates(inp.nvdaRev, 4),
      muGm: gmStates(inp.muGm, 3.5),
      muRev: revStates(inp.muRev, 3.5),
    },
    orcl: cdsEvents(inp.orclCds, 150, 300),
    big: meanEvents(inp.bigCds, 60, 100),
    mkt: {
      copper: marketStates(inp.copper, MKT),
      silverGold: marketStates(inp.silverGold, MKT),
      smh: marketStates(inp.smh, MKT),
    },
  };
}

export type DayReading = {
  date: string;
  quarter?: QuarterEval;
  items: Partial<Record<ItemKey, State>>;
  score: Score;
};

/** 某天各项的读数与综合分(季频按生效日,日频按各自的沿用规则) */
export function readDay(p: Prepared, date: string): DayReading {
  const quarter = quarterAt(p.quarters, date);
  const qState = (pts: number | undefined, value: number | undefined, level: Level): State | undefined =>
    quarter && pts !== undefined && value !== undefined
      ? { date: quarter.q, value, level, pts, availableAt: quarter.availableAt }
      : undefined;
  const items: Partial<Record<ItemKey, State>> = {
    capexOcf: qState(
      quarter?.capexPts,
      quarter?.capexOcf,
      quarter?.capexOcf !== undefined ? capexLevel(quarter.capexOcf) : 0,
    ),
    // value:同比 %(不可比时为 TTM FCF 百万美元,卡片按 fcfNote 显示)
    fcfYoy: qState(
      quarter?.fcfPts,
      quarter?.fcfYoy !== undefined ? quarter.fcfYoy * 100 : quarter?.fcf,
      fcfYoyScore(quarter?.fcf, quarter?.fcfPrev)?.level ?? 0,
    ),
    return: qState(quarter?.returnPts, quarter?.r, 0),
    orclCds: cdsAt(p.orcl, date, 100, 400, 10),
    bigCds: cdsAt(p.big, date, 40, 150, 5),
    nvdaGm: datedAt(p.up.nvdaGm, date),
    nvdaRev: datedAt(p.up.nvdaRev, date),
    muGm: datedAt(p.up.muGm, date),
    muRev: datedAt(p.up.muRev, date),
    copper: marketAt(p.mkt.copper, date),
    silverGold: marketAt(p.mkt.silverGold, date),
    smh: marketAt(p.mkt.smh, date),
  };
  const pts = Object.fromEntries(Object.entries(items).flatMap(([k, s]) => (s ? [[k, s.pts]] : [])));
  return { date, quarter, items, score: scoreOf(pts) };
}

/** 历史 / 当前的时间轴:日频项日期并集,从 2023-01 起;日频全挂时用最新一季的生效日兜底 */
function timeline(inp: MonitorInputs, p: Prepared): string[] {
  const daily = [inp.orclCds, ...inp.bigCds, inp.copper, inp.silverGold, inp.smh].flat().map((x) => x.date);
  const dates = [...new Set(daily)].filter((d) => d >= HISTORY_START).toSorted();
  if (dates.length) return dates;
  const lastAvail = p.quarters
    .map((q) => q.availableAt)
    .filter(Boolean)
    .toSorted()
    .at(-1);
  return lastAvail ? [lastAvail] : [];
}

export type MonitorHistory = {
  score: Point[];
  coverage: Point[];
  color: Record<Exclude<Color, 'pending'>, Point[]>;
  /** 资金阶段切换生效的那天(值 1),历史图上画竖线 */
  switches: Point[];
};

export function monitorHistory(inp: MonitorInputs): MonitorHistory {
  const p = prepare(inp);
  const rows = timeline(inp, p).map((d) => readDay(p, d));
  const flag = (c: Exclude<Color, 'pending'>) =>
    rows.flatMap((r) => (r.quarter ? [{ date: r.date, value: r.quarter.color === c ? 1 : 0 }] : []));
  const switches = rows.flatMap((r, i) =>
    i > 0 && r.quarter && rows[i - 1].quarter && r.quarter.funding !== rows[i - 1].quarter!.funding
      ? [{ date: r.date, value: 1 }]
      : [],
  );
  return {
    score: rows.flatMap((r) => (Number.isFinite(r.score.total) ? [{ date: r.date, value: r.score.total }] : [])),
    coverage: rows.map((r) => ({ date: r.date, value: r.score.coverage })),
    color: { green: flag('green'), yellow: flag('yellow'), orange: flag('orange'), red: flag('red') },
    switches,
  };
}

/** capexOcf 在 OCF ≤ 0 时为 Infinity(JSON 里会变 null,显示时按 ocf ≤ 0 判「∞」) */
export type Weakest = { ticker: string; q: string; capexOcf: number; ocf: number; fcf: number; debtFin?: number };

/** 最弱成员:五家里该季 capex ÷ OCF 最高的那家 */
export function weakestMember(members: Record<string, MemberRow[]>, q: string): Weakest | undefined {
  const rows = Object.entries(members).flatMap(([ticker, rs]) => {
    const r = rs.find((x) => x.q === q);
    const c = ratioCapexOcf(r);
    return r && c !== undefined
      ? [{ ticker, q, capexOcf: c, ocf: r.ocf!, fcf: r.ocf! - r.capex!, debtFin: r.debtFin }]
      : [];
  });
  return rows.toSorted((a, b) => b.capexOcf - a.capexOcf)[0];
}

export type Snapshot = {
  date: string;
  reading: DayReading;
  /** 当前「资金阶段 + 颜色」这一段从哪季开始(所属期)、哪天生效 */
  since?: { q: string; availableAt: string };
  weakest?: Weakest;
  replay: QuarterEval[];
};

export function monitorSnapshot(inp: MonitorInputs): Snapshot | undefined {
  const p = prepare(inp);
  const date = timeline(inp, p).at(-1);
  if (!date) return undefined;
  const reading = readDay(p, date);
  const cur = reading.quarter;
  const upto = cur ? p.quarters.slice(0, p.quarters.indexOf(cur) + 1) : [];
  const breakAt = upto.findLastIndex((x) => x.funding !== cur?.funding || x.color !== cur?.color);
  const start = upto[breakAt + 1];

  return {
    date,
    reading,
    since: start ? { q: start.q, availableAt: start.availableAt } : undefined,
    weakest: cur ? weakestMember(inp.members, cur.q) : undefined,
    replay: p.quarters,
  };
}

export { prepare as prepareMonitor };
