// 跑一个策略:全部固定变体 × 两档成交 + 买入持有对照 + 时点校验 + 多起点 (+ 参数网格)。纯函数,取数在 scripts/backtest.ts。
import { type Decision, type EquityPoint, type Exec, EXECS, type Fill, priceTable, runPortfolio } from './engine';
import { checkPointInTime, type Mismatch, type Raw, sampleCutoffs } from './lookahead';
import { metrics } from './metrics';
import type { AnyStrategy, Bound } from './strategies/types';

export type Run = { name: string; exec: Exec; equity: EquityPoint[]; fills: Fill[] };
/** 现金年化利率(%),按日期升序;不给 = 现金收益按 0 */
export type CashRate = { date: string; value: number }[];
export type PitResult = { variant: string; checked: number; mismatches: Mismatch[] };
/** 多起点:每个起点空仓起跑到末尾,各起点结果的分布 */
export type StartDist = {
  name: string;
  exec: Exec;
  starts: number;
  medianCagr: number;
  worst: { date: string; cagr: number };
  /** 跑赢同起点买入持有(净值倍数更高)的起点占比;买入持有自己那行没有 */
  beat?: number;
  medianMdd: number;
  worstMdd: number;
};
export type BacktestResult = {
  benchmark: Run[];
  runs: Run[];
  grid?: { value: number; runs: Run[] }[];
  pit: PitResult[];
  /** true = 逐日校验;false = 抽查(换仓日前后 + 等距) */
  strict: boolean;
  multiStart: StartDist[];
};

/** 起点至少要离末尾这么多天:更短的 CAGR 是噪声 */
const MIN_START_SPAN_DAYS = 365;

/** 每个日历季度第一个决定日的下标(离末尾不足一年的不要) */
export function quarterStarts(dates: string[]): number[] {
  const last = Date.parse(dates[dates.length - 1]);
  const quarter = (d: string) => `${d.slice(0, 4)}Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3)}`;

  return dates.flatMap((d, i) =>
    (i === 0 || quarter(d) !== quarter(dates[i - 1])) && (last - Date.parse(d)) / 86_400_000 >= MIN_START_SPAN_DAYS
      ? [i]
      : [],
  );
}

/** 每个日期取当天或之前最近的利率(年化 %);早于第一个利率点就抛错 */
export function ratesOn(pts: { date: string; value: number }[], dates: string[]): number[] {
  let j = -1;

  return dates.map((d) => {
    while (j + 1 < pts.length && pts[j + 1].date <= d) j++;
    if (j < 0) throw new Error(`现金利率缺 ${d} 及之前的数据`);
    return pts[j].value;
  });
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 从 start 那天空仓起跑(当天按目标权重建仓;nextClose 次日建仓):决定序列照旧用全历史算的,只是持仓从零开始 */
function runBound(
  s: AnyStrategy,
  b: Bound,
  raw: Raw,
  cash: CashRate | undefined,
  decisions = b.decide(raw),
  start = 0,
): Run[] {
  const d = decisions.slice(start);
  const cashRate =
    cash &&
    ratesOn(
      cash,
      d.map((x) => x.date),
    );
  const prices = priceTable(
    raw,
    s.assets,
    d.map((x) => x.date),
  );

  return EXECS.map((exec) => {
    const r = runPortfolio(d, prices, { exec, costBps: s.costBps, cashRate });
    const equity = b.overlay ? b.overlay(r.equity, d, raw, exec) : r.equity;
    return { name: b.name, exec, equity, fills: r.fills };
  });
}

function multiple(eq: EquityPoint[]): number {
  return eq[eq.length - 1].value / eq[0].value;
}

function distribution(runs: Run[][], bench: Run[][] | undefined): StartDist[] {
  return EXECS.map((exec, k) => {
    const rs = runs.map((r) => r[k]);
    const ms = rs.map((r) => ({ date: r.equity[0].date, ...metrics(r.equity) }));
    const worst = ms.reduce((w, m) => (m.cagr < w.cagr ? m : w));
    const beat = bench && rs.filter((r, i) => multiple(r.equity) > multiple(bench[i][k].equity)).length / rs.length;

    return {
      name: rs[0].name,
      exec,
      starts: rs.length,
      medianCagr: median(ms.map((m) => m.cagr)),
      worst: { date: worst.date, cagr: worst.cagr },
      beat,
      medianMdd: median(ms.map((m) => m.mdd)),
      worstMdd: Math.min(...ms.map((m) => m.mdd)),
    };
  });
}

export function runBacktest(
  s: AnyStrategy,
  raw: Raw,
  opts: { strict?: boolean; grid?: boolean; cashRate?: CashRate } = {},
): BacktestResult {
  const strict = opts.strict ?? false;
  const cash = opts.cashRate;
  const decided = s.variants.map((b) => ({ b, decisions: b.decide(raw) }));
  if (!decided[0]?.decisions.length) throw new Error(`${s.id}: 没有任何决定日,检查输入数据`);

  const hold: Bound = {
    name: `买入持有 ${s.benchmark}`,
    decide: () => decided[0].decisions.map((d): Decision => ({ date: d.date, w: { [s.benchmark]: 1 } })),
  };
  const holdDecisions = hold.decide(raw);
  const pit = decided.map(({ b, decisions }) => {
    const cutoffs = strict ? decisions.map((d) => d.date) : sampleCutoffs(decisions);
    return { variant: b.name, ...checkPointInTime(b.decide, raw, s.avail, cutoffs) };
  });
  // 各变体的决定日都一样(同一份输入),起点按第一个变体取
  const starts = quarterStarts(decided[0].decisions.map((d) => d.date));
  const benchStarts = starts.map((i) => runBound(s, hold, raw, cash, holdDecisions, i));

  return {
    benchmark: runBound(s, hold, raw, cash, holdDecisions),
    runs: decided.flatMap(({ b, decisions }) => runBound(s, b, raw, cash, decisions)),
    grid: opts.grid ? s.grid?.points.map((p) => ({ value: p.value, runs: runBound(s, p, raw, cash) })) : undefined,
    pit,
    strict,
    multiStart: starts.length
      ? [
          ...distribution(benchStarts, undefined),
          ...decided.flatMap(({ b, decisions }) =>
            distribution(
              starts.map((i) => runBound(s, b, raw, cash, decisions, i)),
              benchStarts,
            ),
          ),
        ]
      : [],
  };
}
