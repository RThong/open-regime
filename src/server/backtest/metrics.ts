// 净值曲线 → 绩效指标。纯函数。
// Sharpe / Sortino:无风险利率按 0,用每根(日)收益、按实际观测频率年化 —— 近似值,报告里注明。
import { mean } from 'remeda';
import type { EquityPoint, Fill } from './engine';

export type Metrics = { cagr: number; mdd: number; sharpe: number; sortino: number; calmar: number };

const YEAR_MS = 365.25 * 86_400_000;

function years(equity: EquityPoint[]): number {
  return (Date.parse(equity[equity.length - 1].date) - Date.parse(equity[0].date)) / YEAR_MS;
}

/** 每年多少根:按首末实际日期跨度算(美股 ≈252、BTC ≈365),不手配 */
export function periodsPerYear(equity: EquityPoint[]): number {
  return (equity.length - 1) / years(equity);
}

export function metrics(equity: EquityPoint[], perYear = periodsPerYear(equity)): Metrics {
  const rets = equity.slice(1).map((e, i) => e.value / equity[i].value - 1);
  const n = rets.length;
  const avg = mean(rets)!;
  const std = Math.sqrt(rets.reduce((a, b) => a + (b - avg) ** 2, 0) / n);
  const downside = Math.sqrt(rets.filter((r) => r < 0).reduce((a, b) => a + b * b, 0) / n);

  const cagr = (equity[n].value / equity[0].value) ** (perYear / n) - 1;

  // 最大回撤:跑动峰值(命令式扫描)。
  let peak = -Infinity;
  let mdd = 0;
  for (const e of equity) {
    peak = Math.max(peak, e.value);
    mdd = Math.min(mdd, e.value / peak - 1);
  }

  const sharpe = std ? (avg / std) * Math.sqrt(perYear) : 0;
  const sortino = downside ? (avg / downside) * Math.sqrt(perYear) : 0;
  const calmar = mdd ? cagr / Math.abs(mdd) : 0;
  return { cagr, mdd, sharpe, sortino, calmar };
}

/**
 * 分段:从**同一次连续运行**的净值里截(状态、持仓都是接着跑过来的),不重新起跑。
 * 起点 = from 之前最后一个点(段内收益从它算起);段内回撤按段内峰值。不够两个点 = undefined
 */
export function segment(equity: EquityPoint[], from: string, to = '9999-12-31'): EquityPoint[] | undefined {
  const i = equity.findIndex((e) => e.date >= from);
  if (i < 0) return undefined;
  const seg = equity.slice(Math.max(0, i - 1), equity.findLastIndex((e) => e.date <= to) + 1);

  return seg.length >= 2 ? seg : undefined;
}

/** 年均换仓次数 */
export function fillsPerYear(fills: Fill[], equity: EquityPoint[]): number {
  return fills.length / years(equity);
}
