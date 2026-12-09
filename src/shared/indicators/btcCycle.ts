// BTC 周期:分批抄底(AVIV 便宜区 → 供应密度 + 流动性转向 → 趋势确认)+ 离场(流动性红 / 跌破 100 日线)。
// 2026-12-08 定(研究候选,Codex + 复审通过)。取代同日早先的「趋势票 + 流动性净分」综合分:那套每年切 12 次,
// 用户要「不天天盯、不来回切」、抄底和逃顶各有明确信号。参数全是看着 2012 起的历史定的,不算样本外。
// 上半是算法(「BTC › 周期」tab 的页头和表也用它),下半是指标定义(价格上的仓位背景)。
import { isBondHoliday } from '../calc/bondHolidays';
import { type LiqRow, liquidityMarginal, netScore } from './liquidityMarginal';
import { macd } from './ta';
import type { CloseDef, LinePoint, PlotClass } from './types';

export const CYCLE = {
  /** ① 便宜区:AVIV 连续 avivDays 天 < aviv。0.8 抄得太早(2018-06 / 2022-06 / 2026-06 都在半山腰),0.6 只在三轮熊市最深处出现 */
  aviv: 0.6,
  avivDays: 7,
  /** ② 便宜区结束后这么多天内仍算区内 */
  zoneTail: 60,
  /** ② 供应密度(7 日均线,%) */
  density: 13,
  /** ② 流动性转向:净分 > N 周前 */
  turnWeeks: 4,
  /** ③ 流动性不在转弱:净分 ≥ 0 且 ≥ N 周前 */
  weakWeeks: 8,
  maIn: 200,
  /** 离场线比进场线短:200 日线离场平均晚 10~20 个点(bun run backtest btcCycle,2018 起收盘成交:200 日线 ×4.7、100 日线 ×18.6) */
  maOut: 100,
  /** 站上 / 跌破均线都要连续这么多天 */
  maDays: 3,
  /** 流动性净分 ≤ 这个 = 流动性红:持仓清掉、不抄底 */
  liqRed: -2,
  /** 清仓后这么多天内不再买(否则离场条件还亮着时次日又买回) */
  cooldown: 28,
  /**
   * 风险提示(只显示、不进仓位)的档位:1 = 估值高(AVIV > riskAviv)且过了门槛(见 riskGate);在此之上每多一项动能回落(AVIV 低于 riskMomDays 天前)
   * 或破位(连续 maDays 天收在 riskMa 日线下)加一档。细带只在档位 ≥ riskShow 时亮、只分亮 / 不亮;档位另给回测 riskSell 用
   */
  riskAviv: 1.5,
  riskMomDays: 28,
  riskMa: 50,
  /**
   * 风险提示的门槛(2026-12-08 起 'sopr'):'sopr' = 估值高且 riskSoprHold 天内出现过短期持有者 SOPR 顶部背离;'aviv' = 估值高即亮(旧版,回测对照用)。
   * 背离 = 收盘在 365 日最高的 riskSoprNear 以内,近 30 天 SOPR 峰涨幅 ≤ 前一年(扣掉近 30 天)峰涨幅 × riskSoprRatio,且前峰 ≥ riskSoprPeak。
   * 旧版 2013 起亮 1108 天、亮着的日子只 26% 在顶部区(之后一年最多再涨 20% 且跌过 35%,任意一天是 20%);SOPR 门槛亮 541 天 / 9 段、39%(2013-01、2024-05 两段是误报)。
   * bun run backtest btcCycle:拿它进仓位,旧版亮了清仓全样本 ×9000 → ×17;SOPR 门槛 ≥ 2 档清仓 2018 起 ×18.6 → ×33,但主要靠 2021 两次,
   * 2022 起没提升,所以仍只显示。参数看着历史定的;前峰门槛最敏感(1.03 噪声多、≥ 1.05 丢 2017 / 2021)
   */
  riskGate: 'sopr' as 'aviv' | 'sopr',
  riskSoprPeak: 1.04,
  riskSoprRatio: 0.5,
  riskSoprNear: 0.97,
  riskSoprHold: 90,
  /** 风险提示进不进仓位:0 = 只显示;N = 风险档 ≥ N 的日子清仓且不买(降回 N 档以下即恢复正常规则;回测对照用) */
  riskSell: 0,
  /**
   * 细带亮的档位:2 = 估值高 + SOPR 背离之外,还要动能回落(AVIV 低于 riskMomDays 天前)或破位(2026-12-09 用户定)。
   * 2013 起亮 541 → 196 天(逐日算断成 37 截,加 riskShowHold 后图上 16 段);亮着的日子落在顶部区 39% → 53%;2013-01 / 2024-05 两段误报各剩 1 ~ 2 天。
   * 多数顶在过顶前后一周内亮;代价:2025-10 冲顶时 AVIV 还在涨,顶当天不亮(之前 06、08 月各亮过一段)
   */
  riskShow: 2,
  /** 细带亮起后至少保持这么多天(含当天):横盘时「AVIV 低于 28 天前」天天翻,不保持会碎成一截一截(2026-12-09 用户定)。只管显示,档位 / 回测不受影响 */
  riskShowHold: 7,
};
/** 回测扫参数用(server/backtest/strategies/btcCycle);看板只用默认的 CYCLE */
export type CycleParams = typeof CYCLE;

/** 0 空仓 / 1 = 1/3 / 2 = 2/3 / 3 满仓 */
export type Tranche = 0 | 1 | 2 | 3;
/** 抄底仓(①②买的)只按流动性红离场;趋势仓(③买满后)还看 100 日线 */
export type Kind = 'bottom' | 'trend';
export type Trade = { from: Tranche; to: Tranche; why: string };

type Point = { date: string; value: number };

export type CycleInputs = {
  /** BTC 日收盘(UTC 0 点切,含周末;只传已收盘的,见 closedOnly) */
  btc: Point[];
  aviv: Point[];
  /** 供应密度 7 日均线(%) */
  density: Point[];
  liq: LiqRow[];
  /** 短期持有者 SOPR 日值(riskGate = 'sopr' 才用) */
  sopr?: Point[];
};

export type CycleRow = {
  date: string;
  close: number;
  ma100?: number;
  ma200?: number;
  /** 周 MACD 取的那个周日 */
  week?: { date: string; dif: number; dea: number };
  /** 链上值取前一天的(当天 UTC 那点是盘中值、源头会重算) */
  aviv?: number;
  density?: number;
  /** 流动性:按实际可用日取到的那个周三;net4 / net8 = 4 / 8 周前的净分 */
  liq?: { date: string; net: number; net4?: number; net8?: number };
  /** AVIV < 阈值连续几天 */
  cheapDays: number;
  /** 便宜区(含结束后 60 天)到哪天为止;不在区内 = undefined */
  zoneUntil?: string;
  /** 同时收在 200 / 100 日线上连续几天 */
  aboveDays: number;
  /** 收在 100 日线下连续几天 */
  belowDays: number;
  /** 冷却期还剩几天(0 = 没在冷却) */
  cooldownLeft: number;
  /** 当前持有的是否已走过 ①(决定 ② 能不能走) */
  stepOne: boolean;
  tranche: Tranche;
  kind?: Kind;
  /** 当天收盘成交的那一笔(没交易 = undefined) */
  trade?: Trade;
  /** 风险提示档:0 = 无;1 = 估值高且过了门槛(riskGate);2 / 3 = 之外又亮了动能回落、破位中的一个 / 两个。细带亮不亮看 riskShow */
  risk: 0 | 1 | 2 | 3;
};

const DAY = 86_400_000;
function addDays(d: string, n: number) {
  return new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
}

/** 只留已收盘的日线:当天 UTC 那根是盘中值,拿它判定会出一笔收盘前还会变的交易 */
export function closedOnly<T extends { date: string }>(pts: T[], today = new Date().toISOString().slice(0, 10)): T[] {
  return pts.filter((p) => p.date < today);
}

/** 链上日值最多比该用的那天(d − lag)旧这么多天:BRK 停更时旧值不能一直当新值用(否则「AVIV 连续 N 天 < 0.6」会凭旧值数下去) */
export const STALE_DAYS = 2;

/** 升序点里日期 ≤ d − lag 天的最后一个的下标(没有 = −1);给了 maxStale 时,比 d − lag 还旧超过 maxStale 天也算没有 */
function asOfIdx<T extends { date: string }>(pts: T[], lag = 0, maxStale?: number) {
  return (d: string): number => {
    const t = addDays(d, -lag);

    let lo = 0;
    let hi = pts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].date <= t) lo = mid + 1;
      else hi = mid;
    }

    const i = lo - 1;
    const stale = maxStale !== undefined && i >= 0 && pts[i].date < addDays(t, -maxStale);

    return stale ? -1 : i;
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

function movingAvg(xs: number[], n: number): (number | undefined)[] {
  // 前缀和:逐日重算窗口要 O(n·窗口)
  const prefix = xs.reduce<number[]>(
    (acc, x) => {
      acc.push(acc[acc.length - 1] + x);
      return acc;
    },
    [0],
  );

  return xs.map((_, i) => (i + 1 >= n ? (prefix[i + 1] - prefix[i + 1 - n]) / n : undefined));
}

/** 某天亮过,之后 n − 1 天都当亮着(只看过去,不看未来) */
export function holdOn(flags: boolean[], n: number): boolean[] {
  return flags.map((_, i) => flags.slice(Math.max(0, i - n + 1), i + 1).some(Boolean));
}

/** 每天:收盘在 365 日高点附近,且 SOPR 近 30 天的尖峰明显矮于前一年的尖峰(链上取前一天) */
function soprDivergence(btc: Point[], sopr: Point[], cfg: CycleParams): boolean[] {
  // 只认前一天那个点(当天 UTC 那点是盘中值);缺了当 NaN、不往后沿用旧值 —— 源停更时不该继续按旧尖峰判背离
  const byDate = new Map(sopr.map((p) => [p.date, p.value]));
  const s = btc.map((p) => byDate.get(addDays(p.date, -1)) ?? Number.NaN);
  const closes = btc.map((p) => p.value);
  const max = (xs: number[], from: number, to: number) =>
    // SOPR 开始前是 NaN,跳过(Math.max 碰到 NaN 整体变 NaN);窗口全空 = −∞
    Math.max(...xs.slice(Math.max(0, from), to).filter((x) => !Number.isNaN(x)));

  // 窗口都含当天(与研究脚本同口径):365 日高点 = 第 k−365 ~ k 天,近 30 天 = k−30 ~ k,前一年 = k−365 ~ k−31
  return btc.map((p, k) => {
    if (k < 365 || p.value < cfg.riskSoprNear * max(closes, k - 365, k + 1)) return false;
    // 近 30 天缺点(源停更 / 沿用旧缓存)= 不判:缺的天会把「近期尖峰」压低,反而判成背离
    if (s.slice(k - 30, k + 1).some(Number.isNaN)) return false;
    const recent = max(s, k - 30, k + 1) - 1;
    const prior = max(s, k - 365, k - 30) - 1;
    return prior >= cfg.riskSoprPeak - 1 && recent <= cfg.riskSoprRatio * prior;
  });
}

export function btcCycle({ btc, aviv, density, liq, sopr }: CycleInputs, cfg: CycleParams = CYCLE): CycleRow[] {
  // 没传 SOPR = 从不背离(回测时点校验会截到 SOPR 还没开始的早期)
  const div = cfg.riskGate === 'sopr' ? soprDivergence(btc, sopr ?? [], cfg) : [];
  const closes = btc.map((p) => p.value);
  const ma100 = movingAvg(closes, cfg.maOut);
  const ma200 = movingAvg(closes, cfg.maIn);
  const maRisk = movingAvg(closes, cfg.riskMa);
  // 周线 = 每周日(UTC)收盘那根;周日收盘即可用
  const weekBars = btc.filter((p) => new Date(p.date).getUTCDay() === 0).map((p) => ({ time: p.date, close: p.value }));
  const weeks = macd(weekBars).map((m) => ({ date: m.time, dif: m.dif, dea: m.dea }));
  // G 开始有数据之后某周缺 G = 回购序列还没跟上,当这周还没发布、沿用上一周(当 0 会把生效的紧临时抹掉)
  const gStart = liq.find((r) => r.g)?.date ?? '9999';
  const liqPts = liq
    .filter((r) => (r.q || r.g || r.p) && (r.g || r.date < gStart))
    .map((r) => ({ date: liqAvailable(r.date), wed: r.date, net: netScore(r) }));
  const at = {
    week: asOfIdx(weeks),
    aviv: asOfIdx(aviv, 1, STALE_DAYS),
    avivBack: asOfIdx(aviv, 1 + cfg.riskMomDays, STALE_DAYS),
    density: asOfIdx(density, 1, STALE_DAYS),
    liq: asOfIdx(liqPts),
  };

  // 状态机:逐日往前走,状态跨天保留
  const s = {
    tranche: 0 as Tranche,
    kind: undefined as Kind | undefined,
    t1: false,
    t2: false,
    cheap: 0,
    above: 0,
    below: 0,
    belowRisk: 0,
    zoneUntil: -1,
    lastExit: Number.NEGATIVE_INFINITY,
  };

  return btc.map((p, k): CycleRow => {
    const m100 = ma100[k];
    const m200 = ma200[k];
    const week = weeks[at.week(p.date)];
    const av = aviv[at.aviv(p.date)]?.value;
    const dn = density[at.density(p.date)]?.value;
    const li = at.liq(p.date);
    const l = liqPts[li];
    const liqRow = l && {
      date: l.wed,
      net: l.net,
      net4: liqPts[li - cfg.turnWeeks]?.net,
      net8: liqPts[li - cfg.weakWeeks]?.net,
    };

    s.above = m100 !== undefined && m200 !== undefined && p.value > m200 && p.value > m100 ? s.above + 1 : 0;
    s.below = m100 !== undefined && p.value < m100 ? s.below + 1 : 0;
    s.belowRisk = maRisk[k] !== undefined && p.value < maRisk[k]! ? s.belowRisk + 1 : 0;
    s.cheap = av !== undefined && av < cfg.aviv ? s.cheap + 1 : 0;
    if (s.cheap) s.zoneUntil = k + cfg.zoneTail;

    const avBack = aviv[at.avivBack(p.date)]?.value;
    const rich = av !== undefined && av > cfg.riskAviv;
    // 背离只在新高附近那几天成立,亮过之后保持 riskSoprHold 天
    const gated = cfg.riskGate === 'aviv' || div.slice(Math.max(0, k - cfg.riskSoprHold), k + 1).some(Boolean);
    const fading = avBack !== undefined && av !== undefined && av < avBack;
    const broken = s.belowRisk >= cfg.maDays;
    const risk = (rich && gated ? 1 + Number(fading) + Number(broken) : 0) as CycleRow['risk'];
    const riskOut = cfg.riskSell > 0 && risk >= cfg.riskSell;

    const start = s.tranche;
    const trades: Trade[] = [];
    const set = (to: Tranche, why: string, kind?: Kind) => {
      trades.push({ from: s.tranche, to, why });
      s.tranche = to;
      s.kind = kind;
    };

    // 均线 / 流动性还没数据的早期:只记读数,不判定
    if (m200 !== undefined && liqRow) {
      const { net, net4, net8 } = liqRow;
      const red = net <= cfg.liqRed;
      const trendExit = s.kind === 'trend' && (red || s.below >= cfg.maDays);
      const bottomExit = s.kind === 'bottom' && red;

      if (s.tranche > 0 && (trendExit || bottomExit)) {
        const why = red ? `流动性净分 ${net}` : `连续 ${cfg.maDays} 天收在 ${cfg.maOut} 日线下`;
        set(0, `${bottomExit ? '抄底仓' : ''}离场:${why}`);
        s.t1 = s.t2 = false;
        s.lastExit = k;
      } else {
        if (riskOut && s.tranche > 0) {
          set(0, `风险提示 ${risk} 档:清仓`);
          s.t1 = s.t2 = false;
        }
        const coolOk = k - s.lastExit >= cfg.cooldown && !riskOut;
        const canBottom = !red && coolOk;
        if (canBottom && !s.t1 && s.tranche === 0 && s.cheap >= cfg.avivDays) {
          s.t1 = true;
          set(1, `① AVIV 连续 ${cfg.avivDays} 天 < ${cfg.aviv}`, 'bottom');
        }
        // ② 要求 ① 在前一天之前已成交:分批是分在不同日子
        const turned = net4 !== undefined && net > net4;
        const inZone = k <= s.zoneUntil;
        if (canBottom && s.t1 && !s.t2 && start === 1 && inZone && dn !== undefined && dn >= cfg.density && turned) {
          s.t2 = true;
          set(2, `② 供应密度 ${dn.toFixed(1)}% + 流动性 ${net4}→${net}`, 'bottom');
        }
        // 8 周前取不到 = 不满足(不能把「无法验证」当通过)
        const liqOk = net >= 0 && net8 !== undefined && net >= net8;
        if (s.tranche < 3 && coolOk && s.above >= cfg.maDays && week && week.dif > week.dea && liqOk) {
          set(3, `③ 站上 ${cfg.maIn} / ${cfg.maOut} 日线 + 周 MACD 多 + 流动性不弱`, 'trend');
        }
      }
    }

    return {
      date: p.date,
      close: p.value,
      risk,
      ma100: m100,
      ma200: m200,
      week,
      aviv: av,
      density: dn,
      liq: liqRow,
      cheapDays: s.cheap,
      zoneUntil: k <= s.zoneUntil ? addDays(p.date, s.zoneUntil - k) : undefined,
      aboveDays: s.above,
      belowDays: s.below,
      cooldownLeft: Math.max(0, cfg.cooldown - (k - s.lastExit)),
      stepOne: s.t1,
      tranche: s.tranche,
      kind: s.tranche ? s.kind : undefined,
      // 同一天连走两步(如 ① 后紧接 ③)合成一笔
      trade: trades.length
        ? { from: trades[0].from, to: s.tranche, why: trades.map((t) => t.why).join(';') }
        : undefined,
    };
  });
}

// ─── 指标定义 ───────────────────────────────────────────

const SERIES_INPUTS = {
  aviv: { kind: 'series', title: 'AVIV', default: 'btcAviv' },
  density: { kind: 'series', title: '供应密度', default: 'btcSupplyDensity' },
  sopr: { kind: 'series', title: '短期持有者 SOPR', default: 'btcSthSopr' },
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

// 各档色相拉开、都避开 K 线的涨绿跌红;淡到不压 K 线。空仓不染色
const POS_CLASSES: PlotClass[] = [
  { title: '空仓', color: '#737373', opacity: 0 },
  { title: '1/3', color: '#f59e0b', opacity: 0.1 },
  { title: '2/3', color: '#0ea5e9', opacity: 0.14 },
  { title: '满仓', color: '#a78bfa', opacity: 0.16 },
];
// 风险提示画在底部细带:档位 ≥ riskShow 就亮,只分亮 / 不亮(再分深浅没增量,2026-12-08 用户定)
const RISK = '#f43f5e';
const RISK_CLASSES: PlotClass[] = [
  { title: '不亮', color: RISK, opacity: 0 },
  { title: '估值高 + SOPR 背离 + 转弱', color: RISK, opacity: 0.7 },
];

export const BTC_CYCLE: CloseDef = {
  label: 'BTC 周期',
  title: () => 'BTC 周期',
  place: 'overlay',
  timeframe: 'D',
  legsOffAxis: true,
  inputs: SERIES_INPUTS,
  // 同一格里排前面的画在上层:细带压在仓位底色上,玫红不被染色
  plots: () => [
    { key: 'risk', title: '风险提示', color: RISK, kind: 'background', strip: true, classes: RISK_CLASSES },
    { key: 'pos', title: '仓位(研究候选)', color: '#a78bfa', kind: 'background', classes: POS_CLASSES },
  ],
  compute: (pts, _i, { series: s }) => {
    const rows = btcCycle({
      btc: closedOnly(dated(pts)),
      aviv: dated(s.aviv),
      density: dated(s.density),
      sopr: dated(s.sopr),
      liq: liquidityMarginal({
        reserves: dated(s.reserves),
        repo: dated(s.repo),
        sofr: dated(s.sofr),
        iorb: dated(s.iorb),
        y1: dated(s.y1),
        y10: dated(s.y10),
      }),
    });

    const lit = holdOn(
      rows.map((r) => r.risk >= CYCLE.riskShow),
      CYCLE.riskShowHold,
    );

    return [
      rows.map((r, i) => ({ time: r.date, value: lit[i] ? 1 : 0 })),
      rows.map((r) => ({ time: r.date, value: r.tranche })),
    ];
  },
};
