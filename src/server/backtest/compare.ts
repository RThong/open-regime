// 变体 vs 主变体:多了 / 少了哪些换仓,以及净值差拆到各「分歧段」(两者持仓目标不同的连续几天)。纯函数。
// 分歧段贡献 = 段内变体收益 ÷ 段内主变体收益 − 1;所有段连乘 × 残差 = 总净值比。
// 残差 = 持仓目标相同那些天的差(换仓后漂移比例不同、叠加层如 put、换仓成本),单独列出、不硬摊。
import type { Run } from './backtest';
import type { Fill, Weights } from './engine';

export type Divergence = {
  from: string;
  to: string;
  days: number;
  variant: Weights;
  main: Weights;
  rVariant: number;
  rMain: number;
  contrib: number;
};
export type Comparison = {
  name: string;
  onlyVariant: Fill[];
  onlyMain: Fill[];
  /** 全程净值比 − 1 */
  total: number;
  residual: number;
  segments: Divergence[];
};

function same(a: Weights, b: Weights): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
}

/** 每天收盘(成交之后)持有的目标权重 */
function held(run: Run): Weights[] {
  const byDate = new Map(run.fills.map((f) => [f.date, f.to]));
  return run.equity.reduce<Weights[]>((acc, e) => {
    acc.push(byDate.get(e.date) ?? acc[acc.length - 1] ?? {});
    return acc;
  }, []);
}

function fillKey(f: Fill): string {
  return `${f.date}|${JSON.stringify(
    Object.entries(f.to)
      .filter(([, v]) => v !== 0)
      .sort(),
  )}`;
}

export function compareRuns(variant: Run, main: Run): Comparison {
  const n = variant.equity.length;
  if (n !== main.equity.length || variant.equity[0].date !== main.equity[0].date) {
    throw new Error(`${variant.name} 与 ${main.name} 日期不一致,无法对比`);
  }

  const hv = held(variant);
  const hm = held(main);
  const ret = (r: Run, i: number) => r.equity[i].value / r.equity[i - 1].value;

  // 第 i 天的收益由第 i − 1 天收盘后的持仓决定;持仓不同的连续几天归成一段,段内任一边换仓就另起一段
  // (表里的两列持仓才对得上整段)(命令式扫描)
  const segments: Divergence[] = [];
  let open: Divergence | undefined;
  for (let i = 1; i < n; i++) {
    if (same(hv[i - 1], hm[i - 1])) {
      open = undefined;
      continue;
    }
    if (!open || !same(open.variant, hv[i - 1]) || !same(open.main, hm[i - 1])) {
      open = {
        from: variant.equity[i - 1].date,
        to: '',
        days: 0,
        variant: hv[i - 1],
        main: hm[i - 1],
        rVariant: 1,
        rMain: 1,
        contrib: 0,
      };
      segments.push(open);
    }
    open.to = variant.equity[i].date;
    open.days += 1;
    open.rVariant *= ret(variant, i);
    open.rMain *= ret(main, i);
  }

  const done = segments.map((s) => ({
    ...s,
    rVariant: s.rVariant - 1,
    rMain: s.rMain - 1,
    contrib: s.rVariant / s.rMain - 1,
  }));
  const total =
    variant.equity[n - 1].value / variant.equity[0].value / (main.equity[n - 1].value / main.equity[0].value) - 1;
  const explained = done.reduce((p, s) => p * (1 + s.contrib), 1);
  const mainKeys = new Set(main.fills.map(fillKey));
  const variantKeys = new Set(variant.fills.map(fillKey));

  return {
    name: variant.name,
    onlyVariant: variant.fills.filter((f) => !mainKeys.has(fillKey(f))),
    onlyMain: main.fills.filter((f) => !variantKeys.has(fillKey(f))),
    total,
    residual: (1 + total) / explained - 1,
    segments: done,
  };
}
