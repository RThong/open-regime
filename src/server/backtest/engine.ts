// 通用日线回测撮合。纯函数。
// 输入:策略每天给的目标权重(资产 → 占净值比例,剩下的是现金)+ 各资产复权收盘价。
// 现金收益默认按 0;传 cashRate(年化 %,与 decisions 同下标)则按前一天的利率 ACT/360 计息,负现金(加杠杆)同样付息。
// 记账按持仓份数:只在目标权重**变化**的那天调仓,之间持仓随价格漂移 —— 不是每天再平衡
// (半仓 BTC、价格 100 → 200 → 100:持币不动净值回到 1,每天再平衡是 1.125,是另一个策略)。
// 成交时点不由策略定,只由 exec 定,两档总是并排出(见 EXEC):
//   close     = 第 t 天收盘出信号、按 t 收盘价成交(盘中估算、收盘前下单的情景;TradingView 的 process_orders_on_close)
//   nextClose = 按下一根收盘价成交(只看前一天看板的情景);等待期间仍持旧仓
// 成本:按实际买卖的资产金额收单边 bp,现金进出不另收。期末还没成交的指令不计。

export type Weights = Record<string, number>;
export type Decision = { date: string; w: Weights; why?: string; tags?: Record<string, boolean> };
export type EquityPoint = { date: string; value: number };
/** 资产 → 与 decisions 同下标的复权收盘价 */
export type PriceTable = Record<string, number[]>;
export type Exec = 'close' | 'nextClose';
export type Fill = { signalDate: string; date: string; from: Weights; to: Weights; cost: number; why?: string };
export type RunResult = { equity: EquityPoint[]; fills: Fill[] };

export const EXEC_LAG: Record<Exec, number> = { close: 0, nextClose: 1 };
export const EXECS: Exec[] = ['close', 'nextClose'];

function sameWeights(a: Weights, b: Weights): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
}

/** 按 decisions 的日期从各资产价格序列取价;缺价 / 非正数直接抛错(漏数不能静默当休市) */
export function priceTable(
  series: Record<string, { date: string; value: number }[]>,
  assets: string[],
  dates: string[],
): PriceTable {
  return Object.fromEntries(
    assets.map((a) => {
      const byDate = new Map((series[a] ?? []).map((p) => [p.date, p.value]));
      const px = dates.map((d) => {
        const v = byDate.get(d);
        if (v === undefined || !(v > 0)) throw new Error(`${a} 缺 ${d} 的价格`);
        return v;
      });
      return [a, px];
    }),
  );
}

export function runPortfolio(
  decisions: Decision[],
  prices: PriceTable,
  { exec, costBps, cashRate }: { exec: Exec; costBps: number; cashRate?: number[] },
): RunResult {
  const lag = EXEC_LAG[exec];
  const cost = costBps / 1e4;
  const used = new Set(decisions.flatMap((d) => Object.keys(d.w)));
  const missing = [...used].filter((a) => !prices[a]);
  if (missing.length) throw new Error(`缺价格:${missing.join(', ')}`);

  // 第 i 天要成交的指令 = 第 i − lag 天的目标相对前一天变了
  const orderAt = (i: number): Decision | undefined => {
    const t = i - lag;
    if (t < 0) return undefined;
    const prev = t > 0 ? decisions[t - 1].w : {};
    return sameWeights(decisions[t].w, prev) ? undefined : decisions[t];
  };

  // 持仓跨日累积(命令式扫描):份数 + 现金
  const shares: Record<string, number> = {};
  let cash = 1;
  const equity: EquityPoint[] = [];
  const fills: Fill[] = [];
  const valueAt = (i: number) => Object.entries(shares).reduce((s, [a, q]) => s + q * prices[a][i], cash);

  decisions.forEach((d, i) => {
    if (cashRate && i > 0) {
      const days = (Date.parse(d.date) - Date.parse(decisions[i - 1].date)) / 86_400_000;
      cash *= 1 + (cashRate[i - 1] / 100) * (days / 360);
    }
    const order = orderAt(i);
    if (order) {
      const eq = valueAt(i);
      const from = Object.fromEntries(Object.entries(shares).map(([a, q]) => [a, (q * prices[a][i]) / eq]));
      const assets = new Set([...Object.keys(shares), ...Object.keys(order.w)]);
      const traded = [...assets].reduce((s, a) => {
        const want = ((order.w[a] ?? 0) * eq) / prices[a][i];
        const delta = Math.abs(want - (shares[a] ?? 0)) * prices[a][i];
        shares[a] = want;
        return s + delta;
      }, 0);
      const fee = traded * cost;
      const invested = Object.entries(shares).reduce((s, [a, q]) => s + q * prices[a][i], 0);

      cash = eq - invested - fee;
      fills.push({ signalDate: order.date, date: d.date, from, to: order.w, cost: fee, why: order.why });
    }
    equity.push({ date: d.date, value: valueAt(i) });
  });

  return { equity, fills };
}
