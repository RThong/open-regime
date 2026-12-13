// 产业监控 v4 的输入拼装(纯函数):各家 TTM 资金读数 + 五家 ROIC 合计行 + WACC + 首次申报日 → shared/calc/industryMonitor 的 MonitorInputs。
// 读库 / 现拉都在调用方(routes/regime 的 monitorRead),这里只对齐与求和。
import { calQuarter } from '../../shared/calc/calQuarter';
import type { Dated, FundRow, MemberRow, MonitorInputs, Point } from '../../shared/calc/industryMonitor';
import type { RoicRow } from './buyerRoic';

const DAY = 86_400_000;
// 取不到首次申报日的那家:按「期末 + 45 天」
const FALLBACK_LAG_DAYS = 45;

export type FundingRow = { q: string; periodEnd: string; capex?: number; ocf?: number; debtFin?: number };
/** ticker → 期末 → 首次申报日 */
export type FirstFiled = Record<string, Record<string, string>>;

function availableAt(first: FirstFiled, ticker: string, periodEnd: string): string {
  return (
    first[ticker]?.[periodEnd] ?? new Date(Date.parse(periodEnd) + FALLBACK_LAG_DAYS * DAY).toISOString().slice(0, 10)
  );
}

/** 季频点(期末日期)→ 带首次申报生效日 */
export function withAvailable(points: Point[], ticker: string, first: FirstFiled): Dated[] {
  return points.map((p) => ({ ...p, availableAt: availableAt(first, ticker, p.date) }));
}

/**
 * 五家合计:资金三项在五家都有的季度才求和(某项缺任一家 → 该项缺);生效日 = 五家首次申报日的最大值;
 * NOPAT / IC 来自 ROIC 合计行(美元,换成百万美元与资金项同单位),WACC 按日历季度对上
 */
export function assembleFund(
  funding: Record<string, FundingRow[]>,
  roic: RoicRow[],
  wacc: Point[],
  first: FirstFiled,
): FundRow[] {
  const tickers = Object.keys(funding);
  const byT = Object.fromEntries(tickers.map((t) => [t, new Map(funding[t].map((r) => [r.q, r]))]));
  const roicQ = new Map(roic.map((r) => [r.q, r]));
  const waccQ = new Map(wacc.map((p) => [calQuarter(p.date), p.value]));
  const quarters = [
    ...new Set([...tickers.flatMap((t) => funding[t].map((r) => r.q)), ...roic.map((r) => r.q)]),
  ].toSorted();

  return quarters.flatMap((q) => {
    const rows = tickers.map((t) => byT[t].get(q));
    if (rows.some((r) => !r)) return [];
    const sum = (k: 'capex' | 'ocf' | 'debtFin') =>
      rows.every((r) => r![k] !== undefined) ? rows.reduce((s, r) => s + r![k]!, 0) : undefined;
    const avail = tickers
      .map((t, i) => availableAt(first, t, rows[i]!.periodEnd))
      .toSorted()
      .at(-1)!;
    const rr = roicQ.get(q);
    return [
      {
        q,
        availableAt: avail,
        capex: sum('capex'),
        ocf: sum('ocf'),
        debtFin: sum('debtFin'),
        nopat: rr ? rr.nopat / 1e6 : undefined,
        ic: rr ? rr.ic / 1e6 : undefined,
        wacc: waccQ.get(q),
      },
    ];
  });
}

export function assembleMembers(funding: Record<string, FundingRow[]>): Record<string, MemberRow[]> {
  return Object.fromEntries(
    Object.entries(funding).map(([t, rows]) => [
      t,
      rows.map(({ q, capex, ocf, debtFin }) => ({ q, capex, ocf, debtFin })),
    ]),
  );
}

export type { MonitorInputs };
