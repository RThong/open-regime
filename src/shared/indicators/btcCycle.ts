// BTC 周期:主阶段(只看趋势)+ 并列标签(过热 / 流动性红 / 低估 / 投降)+ 仓位(研究候选)。
// 2026-12-07 定(Codex 复核后的修订版):阶段只作描述;仓位 = 趋势票 + 流动性净分 − 过热扣分,绝对值指标(估值 / 情绪)不加仓。
// 上半是算法(「BTC › 周期」tab 的页头和表也用它),下半是指标定义(价格上的仓位背景 + 阶段细带、综合分走势)。
import { alertRule } from '../alertRules';
import { isBondHoliday } from '../calc/bondHolidays';
import { LIQ, type LiqRow, liquidityMarginal, netScore } from './liquidityMarginal';
import { macd, rsi } from './ta';
import type { CloseDef, LinePoint, PlotClass } from './types';

function level(id: Parameters<typeof alertRule>[0], k: number) {
  return alertRule(id).levels?.[k]?.price ?? Number.NaN;
}

/** 切点:估值 / 情绪 / 夏普沿用 alertRules 的报警线,其余是教科书默认 */
export const CYCLE = {
  ma: 200,
  hiDays: 365,
  /** 距 365 天最高收盘回撤到这里 = 下跌,浅于它 = 趋势破坏(只作描述) */
  ddDown: -0.25,
  wRsiHot: 80,
  sharpeHot: level('btcSharpe1y', 1),
  avivCheap: level('btcAviv', 0),
  avivHot: level('btcAviv', 1),
  fngPanic: level('cryptoFng', 0),
  fngHot: level('cryptoFng', 1),
  lossPanic: level('btcRealizedLoss', 0),
  liqRedNet: -2,
  /** 主阶段与标签:新值连续 N 天才生效(显示稳定用,3 不是调出来的) */
  confirm: 3,
};

export type Stage = '上升' | '趋势破坏' | '下跌';
export const TAGS = ['过热', '流动性红', '低估', '投降'] as const;
export type Tag = (typeof TAGS)[number];
export type Position = 0 | 0.5 | 1;

type Point = { date: string; value: number };

export type CycleInputs = {
  /** BTC 日收盘(UTC 0 点切,含周末) */
  btc: Point[];
  sharpe: Point[];
  aviv: Point[];
  loss: Point[];
  fng: Point[];
  liq: LiqRow[];
};

export type CycleRow = {
  date: string;
  close: number;
  ma?: number;
  /** 周 MACD 取的那个周日 */
  week?: { date: string; dif: number; dea: number; rsi?: number };
  sharpe?: number;
  /** 链上值取的是前一天的(当天 UTC 那点是盘中值、源头会重算) */
  aviv?: number;
  loss?: number;
  fng?: number;
  dd: number;
  /** 流动性:按实际可用日取到的那个周三 */
  liq?: { date: string; net: number; reds: number };
  /** 趋势三票:收盘 > 200 日均线、周 MACD DIF > DEA、1 年夏普 > 0;任一缺数据 = undefined */
  votes?: { ma: boolean; macd: boolean; sharpe: boolean };
  hot: { sharpe: boolean; aviv: boolean; rsi: boolean; fng: boolean };
  rawStage?: Stage;
  stage?: Stage;
  rawTags: Tag[];
  tags: Tag[];
  score?: number;
  pos?: Position;
};

const DAY = 86_400_000;
function addDays(d: string, n: number) {
  return new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
}

/** 升序点里日期 ≤ d − lag 天的最后一个 */
function asOf<T extends { date: string }>(pts: T[], lag = 0) {
  return (d: string): T | undefined => {
    const t = addDays(d, -lag);

    let lo = 0;
    let hi = pts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].date <= t) lo = mid + 1;
      else hi = mid;
    }

    return pts[lo - 1];
  };
}

/**
 * 周三数据的 H.4.1 周四美东傍晚发(UTC 当天收盘前)→ 周四可用;周四休市推到周五(感恩节、独立日等,2020 ~ 2025 对过官网)。
 * 联邦机构临时关门推迟的周规则推不出来,单独登记(周三 → 实际发布日)
 */
const H41_LATE: Record<string, string> = {
  '2025-01-08': '2025-01-10', // 卡特国丧日
  '2025-12-24': '2025-12-29', // 12-26 联邦放假
};
export function liqAvailable(wed: string): string {
  return H41_LATE[wed] ?? addDays(wed, isBondHoliday(addDays(wed, 1)) ? 2 : 1);
}

/** 新值连续 n 个点相同才生效,否则沿用上一生效值(第一个点直接生效) */
function confirm<T>(xs: (T | undefined)[], n: number): (T | undefined)[] {
  let cur: T | undefined;
  let cand: T | undefined;
  let run = 0;

  return xs.map((v) => {
    if (v === undefined) return cur;
    if (cur === undefined || v === cur) {
      cur = v;
      run = 0;
      return cur;
    }
    run = v === cand ? run + 1 : 1;
    cand = v;
    if (run >= n) cur = v;
    return cur;
  });
}

function stageOf(nVotes: number, dd: number): Stage {
  return nVotes >= 2 ? '上升' : dd > CYCLE.ddDown ? '趋势破坏' : '下跌';
}

function positionOf(score: number): Position {
  return score >= 2 ? 1 : score === 1 ? 0.5 : 0;
}

export function btcCycle({ btc, sharpe, aviv, loss, fng, liq }: CycleInputs): CycleRow[] {
  const closes = btc.map((p) => p.value);
  // 前缀和:逐日重算 200 日窗口要 O(n·200)
  const prefix = closes.reduce<number[]>(
    (acc, x) => {
      acc.push(acc[acc.length - 1] + x);
      return acc;
    },
    [0],
  );
  // 周线 = 每周日(UTC)收盘那根;周日收盘即可用(信号在收盘后才用于次日)
  const weekBars = btc.filter((p) => new Date(p.date).getUTCDay() === 0).map((p) => ({ time: p.date, close: p.value }));
  const wRsi = new Map(rsi(weekBars, 14).map((p) => [p.time, p.value]));
  const weeks = macd(weekBars).map((m) => ({ date: m.time, dif: m.dif, dea: m.dea, rsi: wRsi.get(m.time) }));
  // G 开始有数据之后某周缺 G = 回购序列还没跟上,当这周还没发布、沿用上一周(当 0 会把生效的紧临时抹掉,仓位虚高一档)
  const gStart = liq.find((r) => r.g)?.date ?? '9999';
  const liqPts = liq
    .filter((r) => (r.q || r.g || r.p) && (r.g || r.date < gStart))
    .map((r) => ({ date: liqAvailable(r.date), wed: r.date, net: netScore(r), reds: r.reds }));
  const at = {
    week: asOf(weeks),
    sharpe: asOf(sharpe),
    aviv: asOf(aviv, 1),
    loss: asOf(loss, 1),
    fng: asOf(fng),
    liq: asOf(liqPts),
  };

  const base = btc.map((p, i) => {
    const ma = i + 1 >= CYCLE.ma ? (prefix[i + 1] - prefix[i + 1 - CYCLE.ma]) / CYCLE.ma : undefined;
    const hi = Math.max(...closes.slice(Math.max(0, i + 1 - CYCLE.hiDays), i + 1));
    const week = at.week(p.date);
    const sh = at.sharpe(p.date)?.value;
    const av = at.aviv(p.date)?.value;
    const ls = at.loss(p.date)?.value;
    const fg = at.fng(p.date)?.value;
    const l = at.liq(p.date);
    const votes =
      ma === undefined || week === undefined || sh === undefined
        ? undefined
        : { ma: p.value > ma, macd: week.dif > week.dea, sharpe: sh > 0 };
    const hot = {
      sharpe: sh !== undefined && sh > CYCLE.sharpeHot,
      aviv: av !== undefined && av > CYCLE.avivHot,
      rsi: week?.rsi !== undefined && week.rsi > CYCLE.wRsiHot,
      fng: fg !== undefined && fg >= CYCLE.fngHot,
    };
    const dd = p.value / hi - 1;
    const nVotes = votes && Object.values(votes).filter(Boolean).length;
    const anyHot = Object.values(hot).some(Boolean);
    const rawTags = TAGS.filter(
      (t) =>
        ({
          过热: anyHot,
          流动性红: !!l && (l.net <= CYCLE.liqRedNet || l.reds >= LIQ.reds),
          低估: av !== undefined && av < CYCLE.avivCheap,
          投降: (ls !== undefined && ls > CYCLE.lossPanic) || (fg !== undefined && fg <= CYCLE.fngPanic),
        })[t],
    );
    const score = nVotes === undefined || !l ? undefined : nVotes + l.net - (anyHot ? 1 : 0);

    return {
      date: p.date,
      close: p.value,
      ma,
      week,
      sharpe: sh,
      aviv: av,
      loss: ls,
      fng: fg,
      dd,
      liq: l && { date: l.wed, net: l.net, reds: l.reds },
      votes,
      hot,
      rawStage: nVotes === undefined ? undefined : stageOf(nVotes, dd),
      rawTags,
      score,
      pos: score === undefined ? undefined : positionOf(score),
    };
  });

  const stages = confirm(
    base.map((r) => r.rawStage),
    CYCLE.confirm,
  );
  const tagOn = TAGS.map((t) =>
    confirm(
      base.map((r) => r.rawTags.includes(t)),
      CYCLE.confirm,
    ),
  );

  return base.map((r, i) => ({
    ...r,
    stage: stages[i],
    tags: TAGS.filter((_, k) => tagOn[k][i]),
  }));
}

/** 最新生效阶段已持续几天(含当天) */
export function daysInStage(rows: CycleRow[]): number {
  const last = rows.at(-1)?.stage;
  const k = rows.findLastIndex((r) => r.stage !== last);

  return rows.length - 1 - k;
}

// ─── 指标定义 ───────────────────────────────────────────

const SERIES_INPUTS = {
  sharpe: { kind: 'series', title: '1Y 夏普', default: 'btcSharpe1y' },
  aviv: { kind: 'series', title: 'AVIV', default: 'btcAviv' },
  loss: { kind: 'series', title: '已实现亏损', default: 'btcRealizedLoss' },
  fng: { kind: 'series', title: '恐惧贪婪', default: 'cryptoFng' },
  reserves: { kind: 'series', title: '准备金', default: 'reserves' },
  repo: { kind: 'series', title: '回购用量', default: 'repoUsage' },
  sofr: { kind: 'series', title: 'SOFR', default: 'sofr' },
  iorb: { kind: 'series', title: 'IORB', default: 'iorb' },
  y1: { kind: 'series', title: '美债 1Y', default: 'ust1y' },
  y10: { kind: 'series', title: '美债 10Y', default: 'dgs10' },
} as const;

function dated(p: LinePoint[] = []): Point[] {
  return p.map((x) => ({ date: x.time, value: x.value }));
}

function cycleDef(label: string, plots: CloseDef['plots'], out: (rows: CycleRow[]) => LinePoint[][]): CloseDef {
  return {
    label,
    title: () => label,
    place: 'overlay',
    timeframe: 'D',
    legsOffAxis: true,
    inputs: SERIES_INPUTS,
    plots,
    compute: (pts, _i, { series: s }) => {
      const liq = liquidityMarginal({
        reserves: dated(s.reserves),
        repo: dated(s.repo),
        sofr: dated(s.sofr),
        iorb: dated(s.iorb),
        y1: dated(s.y1),
        y10: dated(s.y10),
      });

      return out(
        btcCycle({
          btc: dated(pts),
          sharpe: dated(s.sharpe),
          aviv: dated(s.aviv),
          loss: dated(s.loss),
          fng: dated(s.fng),
          liq,
        }),
      );
    },
  };
}

function pick(rows: CycleRow[], f: (r: CycleRow) => number | undefined): LinePoint[] {
  return rows.flatMap((r) => {
    const v = f(r);
    return v === undefined ? [] : [{ time: r.date, value: v }];
  });
}

export const STAGE_COLOR: Record<Stage, string> = { 上升: '#22c55e', 趋势破坏: '#f59e0b', 下跌: '#ef4444' };
const STAGES = Object.keys(STAGE_COLOR) as Stage[];
const POS_CLASSES: PlotClass[] = [
  { title: '空仓', color: '#737373', opacity: 0.08 },
  { title: '半仓', color: '#f59e0b', opacity: 0.14 },
  { title: '满仓', color: '#22c55e', opacity: 0.14 },
];

// 同一格里排前面的画在上层:细带压在背景上
export const BTC_CYCLE = cycleDef(
  'BTC 周期',
  () => [
    {
      key: 'stage',
      title: '主阶段(生效)',
      color: STAGE_COLOR.上升,
      kind: 'background',
      strip: true,
      classes: STAGES.map((s) => ({ title: s, color: STAGE_COLOR[s], opacity: 0.9 })),
    },
    { key: 'pos', title: '仓位(研究候选)', color: '#22c55e', kind: 'background', classes: POS_CLASSES },
  ],
  (rows) => [pick(rows, (r) => r.stage && STAGES.indexOf(r.stage)), pick(rows, (r) => r.pos && r.pos * 2)],
);

export const BTC_CYCLE_SCORE = {
  ...cycleDef(
    'BTC 周期综合分',
    () => [
      {
        key: 'score',
        title: '综合分(趋势票 + 流动性净分 − 过热)',
        color: '#737373',
        kind: 'line',
        linewidth: 2,
        priceLabel: true,
        refLines: [
          { price: 2, title: '满仓' },
          { price: 1, title: '半仓' },
        ],
      },
    ],
    (rows) => [pick(rows, (r) => r.score)],
  ),
  place: 'pane',
} satisfies CloseDef;
