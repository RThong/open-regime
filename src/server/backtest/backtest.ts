// 跑一个策略:全部固定变体 × 两档成交 + 买入持有对照 + 时点校验 (+ 参数网格)。纯函数,取数在 scripts/backtest.ts。
import { type Decision, type EquityPoint, type Exec, EXECS, type Fill, priceTable, runPortfolio } from './engine';
import { checkPointInTime, type Mismatch, type Raw, sampleCutoffs } from './lookahead';
import type { AnyStrategy, Bound } from './strategies/types';

export type Run = { name: string; exec: Exec; equity: EquityPoint[]; fills: Fill[] };
export type PitResult = { variant: string; checked: number; mismatches: Mismatch[] };
export type BacktestResult = {
  benchmark: Run[];
  runs: Run[];
  grid?: { value: number; runs: Run[] }[];
  pit: PitResult[];
  /** true = 逐日校验;false = 抽查(换仓日前后 + 等距) */
  strict: boolean;
};

function runBound(s: AnyStrategy, b: Bound, raw: Raw, decisions = b.decide(raw)): Run[] {
  const prices = priceTable(
    raw,
    s.assets,
    decisions.map((d) => d.date),
  );

  return EXECS.map((exec) => {
    const r = runPortfolio(decisions, prices, { exec, costBps: s.costBps });
    const equity = b.overlay ? b.overlay(r.equity, decisions, raw, exec) : r.equity;
    return { name: b.name, exec, equity, fills: r.fills };
  });
}

export function runBacktest(s: AnyStrategy, raw: Raw, opts: { strict?: boolean; grid?: boolean } = {}): BacktestResult {
  const strict = opts.strict ?? false;
  const decided = s.variants.map((b) => ({ b, decisions: b.decide(raw) }));
  if (!decided[0]?.decisions.length) throw new Error(`${s.id}: 没有任何决定日,检查输入数据`);

  const hold: Bound = {
    name: `买入持有 ${s.benchmark}`,
    decide: () => decided[0].decisions.map((d): Decision => ({ date: d.date, w: { [s.benchmark]: 1 } })),
  };
  const pit = decided.map(({ b, decisions }) => {
    const cutoffs = strict ? decisions.map((d) => d.date) : sampleCutoffs(decisions);
    return { variant: b.name, ...checkPointInTime(b.decide, raw, s.avail, cutoffs) };
  });

  return {
    benchmark: runBound(s, hold, raw),
    runs: decided.flatMap(({ b, decisions }) => runBound(s, b, raw, decisions)),
    grid: opts.grid ? s.grid?.points.map((p) => ({ value: p.value, runs: runBound(s, p, raw) })) : undefined,
    pit,
    strict,
  };
}
