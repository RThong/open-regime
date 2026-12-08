// 策略的形状。策略文件只写:元数据 + 「原始输入 → 每天目标权重」+ 固定变体 / 参数网格。
// 取数不在这里(纯计算目录,见 scripts/backtest.ts);成交时点、成本记账也不在这里(引擎定,策略改不了)。
import type { Decision, EquityPoint, Exec } from '../engine';
import type { Avail, Raw } from '../lookahead';

export type Strategy<P> = {
  id: string;
  name: string;
  /** 规则或参数每做一次研究性调整就 +1,并同时改 decidedAt */
  version: number;
  /** 参数定稿日:这之后的表现才算样本外;之前是看着历史定的 */
  decidedAt: string;
  costBps: number;
  /** 可交易资产 = raw 里的价格序列 key(复权收盘) */
  assets: string[];
  /** 买入持有的对照资产 */
  benchmark: string;
  /** raw 里每条序列的口径说明(报告头打印) */
  inputs: Record<string, string>;
  /** 发布晚于标签日的序列登记可得日,时点校验按它截断 */
  avail: Avail;
  /** 原始输入 → 每天的目标权重。派生计算(价差、分位、均线……)都要在这里面做,时点校验才查得到 */
  decide: (raw: Raw, params: P) => Decision[];
  /** 策略私有叠加层(如 put 保险):在引擎净值上再算一层,同样按 exec 延迟决定 */
  overlay?: (equity: EquityPoint[], decisions: Decision[], raw: Raw, params: P, exec: Exec) => EquityPoint[];
  /** 固定变体(消融对照),报告默认全部输出 */
  variants: { name: string; params: P }[];
  /** 参数敏感性:在 base 变体上扫一个参数 */
  grid?: { base: string; label: string; values: number[]; apply: (p: P, v: number) => P };
  /** 事件窗 / 周期段(含首尾日),报告另出一张表看各变体在段内的收益和回撤 */
  segments?: { name: string; from: string; to: string }[];
  /** 报告头附加说明(已知简化 / 未计成本的部分) */
  notes?: string[];
};

/** 绑定好参数的一次运行,注册表与报告只认这个(参数类型各策略不同) */
export type Bound = {
  name: string;
  decide: (raw: Raw) => Decision[];
  overlay?: (equity: EquityPoint[], decisions: Decision[], raw: Raw, exec: Exec) => EquityPoint[];
};

export type AnyStrategy = Omit<Strategy<never>, 'decide' | 'overlay' | 'variants' | 'grid'> & {
  variants: Bound[];
  grid?: { base: string; label: string; points: (Bound & { value: number })[] };
};

export function defineStrategy<P>(s: Strategy<P>): AnyStrategy {
  const bind = (name: string, params: P): Bound => {
    const { overlay } = s;
    return {
      name,
      decide: (raw) => s.decide(raw, params),
      overlay: overlay && ((eq, d, raw, exec) => overlay(eq, d, raw, params, exec)),
    };
  };
  const g = s.grid;
  const base = g && s.variants.find((v) => v.name === g.base);
  if (g && !base) throw new Error(`${s.id}: grid.base「${g.base}」不是已有变体`);

  return {
    ...s,
    variants: s.variants.map((v) => bind(v.name, v.params)),
    grid:
      g && base
        ? {
            base: g.base,
            label: g.label,
            points: g.values.map((value) => ({ ...bind(`${g.label} = ${value}`, g.apply(base.params, value)), value })),
          }
        : undefined,
  };
}
