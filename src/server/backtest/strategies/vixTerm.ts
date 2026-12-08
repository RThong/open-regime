// QQQ 核心 + VIX 期货期限结构(VX1 − VX3)择时。设计与消融见 docs/backtest-strategy-vixterm.md。
// 恐慌:一部分 QQQ 换 TQQQ;贪婪:一部分转现金,或叠 put 保险(私有叠加层)。
import { computeSpread } from '../../analytics/termStructure';
import { EXEC_LAG, type Weights } from '../engine';
import { overlayPut, type PutConfig } from '../putLeg';
import { computeStates, DEFAULT_SIGNAL, type DayState, type SignalConfig } from '../signal';
import { defineStrategy } from './types';

type Params = SignalConfig & {
  tqqqSleeve: number; // 恐慌时换入 TQQQ 的比例
  cashSleeve: number; // 贪婪时转现金的比例
  legs: { rotation: boolean; cashInsurance: boolean };
  put?: PutConfig;
};

const PUT: PutConfig = {
  protectedNotional: 0.2,
  premiumBudgetAnnual: 0.02,
  moneyness: 1,
  tenorDays: 21,
  skewMarkup: 1.1,
};

const BASE: Params = {
  ...DEFAULT_SIGNAL,
  panicEntry: 'C',
  tqqqSleeve: 0.3,
  cashSleeve: 0.2,
  legs: { rotation: false, cashInsurance: false },
};
const ROT = { rotation: true, cashInsurance: false };
const BOTH = { rotation: true, cashInsurance: true };

function target(st: DayState, p: Params): Weights {
  if (p.legs.rotation && st.panic) return { QQQ: 1 - p.tqqqSleeve, TQQQ: p.tqqqSleeve };
  if (p.legs.cashInsurance && st.greed) return { QQQ: 1 - p.cashSleeve };
  return { QQQ: 1 };
}

function byDate(pts: { date: string; value: number }[]) {
  return new Map(pts.map((p) => [p.date, p.value]));
}

export const VIX_TERM = defineStrategy<Params>({
  id: 'vixTerm',
  name: 'QQQ + VIX 期限结构择时',
  version: 1,
  decidedAt: '2026-07-05',
  costBps: 5,
  assets: ['QQQ', 'TQQQ'],
  benchmark: 'QQQ',
  inputs: {
    VX1: 'VX 近月连续结算价(库 market_series)',
    VX3: 'VX 第三近月结算价(库 market_series)',
    QQQ: 'QQQ 复权收盘(Yahoo adjclose,含分红)',
    TQQQ: 'TQQQ 复权收盘(Yahoo adjclose)',
    VXN: 'CBOE VXN 收盘(put 腿估权利金)',
  },
  // 全是当天收盘后就有的,不需登记
  avail: {},
  decide: (raw, p) => {
    const qqq = byDate(raw.QQQ);
    const tqqq = byDate(raw.TQQQ);
    const vxn = byDate(raw.VXN);
    // 先四路对齐再算分位(与原始实现同序;对齐日变了,扩张窗口的历史也会变)
    const spread = computeSpread(raw.VX1, raw.VX3)
      .filter((r) => qqq.has(r.date) && tqqq.has(r.date) && vxn.has(r.date))
      .map((r) => ({ date: r.date, value: r.spread }));

    return computeStates(spread, p).map((st) => ({
      date: st.date,
      w: target(st, p),
      tags: { panic: st.panic, greed: st.greed },
      why: st.panic ? '恐慌' : st.greed ? '贪婪' : '常态',
    }));
  },
  // put 只在贪婪期持有;nextClose 只把「买不买」的决定推后一天,估值仍用当天的 QQQ / VXN
  overlay: (equity, decisions, raw, p, exec) => {
    if (!p.put) return equity;
    const lag = EXEC_LAG[exec];
    const qqq = byDate(raw.QQQ);
    const vxn = byDate(raw.VXN);
    const days = decisions.map((d, i) => ({
      date: d.date,
      qqq: qqq.get(d.date) ?? Number.NaN,
      vxn: vxn.get(d.date) ?? Number.NaN,
      greed: decisions[i - lag]?.tags?.greed ?? false,
    }));

    return overlayPut(equity, days, p.put);
  },
  variants: [
    { name: '仅现金(贪婪减仓)', params: { ...BASE, legs: { rotation: false, cashInsurance: true } } },
    ...(['A', 'B', 'C'] as const).map((e) => ({ name: `仅轮动 ${e}`, params: { ...BASE, panicEntry: e, legs: ROT } })),
    ...(['A', 'B', 'C'] as const).map((e) => ({ name: `两腿 ${e}`, params: { ...BASE, panicEntry: e, legs: BOTH } })),
    { name: '仅 put(贪婪)', params: { ...BASE, put: PUT } },
    { name: '轮动 A + put', params: { ...BASE, panicEntry: 'A', legs: ROT, put: PUT } },
  ],
  grid: {
    // 在 B 上扫:C 里倒挂(A)几乎总先触发,分位阈值变不变结果都一样,扫了看不出敏感性
    base: '两腿 B',
    label: 'panicEnterRank',
    values: [80, 82, 84, 85, 86, 88, 90],
    apply: (p, v) => ({ ...p, panicEnterRank: v }),
  },
  // 美股急跌 / 熊市:从 QQQ 前高起,到低点或其后反弹初段(段内收益不是峰谷跌幅,看段内最大回撤)。2018 年的(2 月 Volmageddon、Q4)落在信号预热期(warmup 252 根),各变体都是满仓 QQQ,不列
  segments: [
    { name: '新冠', from: '2020-02-19', to: '2020-04-30' },
    { name: '2022 熊市', from: '2021-11-19', to: '2022-12-28' },
    { name: '2024-08 套息平仓', from: '2024-07-10', to: '2024-08-15' },
    { name: '2025 关税', from: '2025-02-19', to: '2025-04-30' },
  ],
  notes: [
    'A = 恐慌只认倒挂(VX1 > VX3);B = 只认价差分位 ≥ panicEnterRank;C = A 或 B',
    'put 腿:权利金按 VXN × 1.1 用 Black-Scholes 估,买卖 put 不计成本',
    '旧版(2026-12 前 run.ts)每天再平衡到目标权重、换手按含现金的 L1 收费,和这里的结果不同',
  ],
});
