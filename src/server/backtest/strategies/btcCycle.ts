// BTC 周期:分批抄底 / 离场(算法在 shared/indicators/btcCycle,看板「BTC › 周期」tab 用同一份)。
// 仓位档 tranche ÷ 3 = BTC 权重,其余现金;只在换档那天成交、之间持币不动(固定币数,同页面验收测试的记账)。
import { isBondHoliday } from '../../../shared/calc/bondHolidays';
import { btcCycle, CYCLE, type CycleParams, liqAvailable } from '../../../shared/indicators/btcCycle';
import { liquidityMarginal } from '../../../shared/indicators/liquidityMarginal';
import { defineStrategy } from './types';

const DAY = 86_400_000;
function addDays(d: string, n: number) {
  return new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
}

/** 下一个债市营业日(SOFR 次营业日早上发) */
function nextBizDay(d: string): string {
  const n = addDays(d, 1);
  const wd = new Date(n).getUTCDay();
  return wd === 0 || wd === 6 || isBondHoliday(n) ? nextBizDay(n) : n;
}

export const BTC_CYCLE_STRATEGY = defineStrategy<CycleParams>({
  id: 'btcCycle',
  name: 'BTC 周期分批抄底 / 离场',
  version: 1,
  decidedAt: '2026-12-08',
  costBps: 10,
  assets: ['BTC'],
  benchmark: 'BTC',
  inputs: {
    BTC: 'BTC 现货日收盘(Bitstamp,UTC 0 点切,只取已收盘)',
    AVIV: 'BRK AVIV',
    DENSITY: 'BRK 供应密度 7 日均线(%)',
    RESERVES: '准备金 WRBWFRBL(周三时点,十亿美元)',
    REPO: '隔夜正回购用量 RPONTTLD',
    SOFR: 'SOFR',
    IORB: 'IORB(2021-07-29 前接 IOER)',
    Y1: '美债 1Y(财政部 par yield)',
    Y10: '美债 10Y(财政部 par yield)',
  },
  avail: {
    // 当天 UTC 那点是盘中值,次日才定
    AVIV: (d) => addDays(d, 1),
    DENSITY: (d) => addDays(d, 1),
    RESERVES: liqAvailable,
    SOFR: nextBizDay,
  },
  decide: (raw, p) =>
    btcCycle(
      {
        btc: raw.BTC,
        aviv: raw.AVIV,
        density: raw.DENSITY,
        liq: liquidityMarginal({
          reserves: raw.RESERVES,
          repo: raw.REPO,
          sofr: raw.SOFR,
          iorb: raw.IORB,
          y1: raw.Y1,
          y10: raw.Y10,
        }),
      },
      p,
    ).map((r) => ({ date: r.date, w: { BTC: r.tranche / 3 }, why: r.trade?.why })),
  variants: [
    { name: '默认', params: CYCLE },
    // 定稿前比较过的离场线:200 日线离场平均晚 10~20 个点(btcCycle.ts 的 maOut 注释)
    { name: '离场用 200 日线', params: { ...CYCLE, maOut: 200 } },
  ],
  grid: {
    base: '默认',
    label: 'aviv',
    values: [0.5, 0.55, 0.6, 0.65, 0.7, 0.8],
    apply: (p, v) => ({ ...p, aviv: v }),
  },
  notes: [
    '参数是 2026-12-08 看着 2012 起的全部历史定的,定稿日之前都不算样本外',
    '供应密度读的是看板那条 7 日均线;均线只看过去,截断均线和截断原始值等价',
  ],
});
