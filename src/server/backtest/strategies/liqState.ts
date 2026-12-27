// 流动性页两层判定拿 BTC 对照(规格 docs/liquidity-marginal-panel-handoff.md §0.4)。
// 只为检验「这一页能不能当买卖信号」,不是在用的策略;判定与页面同一份 shared/indicators/liquidityState。
import { gEffect, liquidityState, type LiqWeek } from '../../../shared/indicators/liquidityState';
import { liqAvailable } from '../../../shared/indicators/btcCycle';
import { nextBizDay, onOrNextBizDay } from './bizDay';
import { defineStrategy } from './types';

const SINCE = '2018-01-01';

type Params = { hold: (score: number) => boolean };

/** 水温 + 分布。分布 2019-04 才有数,之前只看水温(页面上那段显示「判定不完整」) */
function score(w: LiqWeek): number {
  return (w.p?.state ?? 0) + (gEffect(w) ?? 0);
}

export const LIQ_STATE = defineStrategy<Params>({
  id: 'liqState',
  name: '流动性边际 × BTC(检验用)',
  version: 1,
  decidedAt: '2026-12-27',
  costBps: 10,
  assets: ['BTC'],
  benchmark: 'BTC',
  inputs: {
    BTC: 'BTC 现货日收盘(Bitstamp,UTC 0 点切,只取已收盘)',
    FEDLONG: '联储中长期国债 + MBS(周三时点,十亿美元)',
    FEDTOTAL: '联储国债 + MBS 合计(周三时点,十亿美元)',
    RRP: '隔夜逆回购余额',
    REPO: '隔夜正回购用量 RPONTTLD',
    SOFR: 'SOFR',
    IORB: 'IORB(2021-07-29 前接 IOER)',
    Y1: '美债 1Y(财政部 par yield)',
    Y10: '美债 10Y(财政部 par yield)',
  },
  avail: { FEDLONG: liqAvailable, FEDTOTAL: liqAvailable, SOFR: nextBizDay },
  decide: (raw, { hold }) => {
    // 周三的判定要等当天 SOFR 次营业日发布;周三休市就再顺延
    const weeks = liquidityState({
      fedLong: raw.FEDLONG,
      fedTotal: raw.FEDTOTAL,
      rrp: raw.RRP,
      repo: raw.REPO,
      sofr: raw.SOFR,
      iorb: raw.IORB,
      y1: raw.Y1,
      y10: raw.Y10,
    }).map((w) => ({ from: nextBizDay(onOrNextBizDay(w.date)), score: score(w) }));

    return raw.BTC.filter((p) => p.date >= SINCE).map(({ date }) => {
      const s = weeks.findLast((w) => w.from <= date)?.score ?? 0;
      return { date, w: { BTC: hold(s) ? 1 : 0 } };
    });
  },
  variants: [
    { name: '偏紧空仓', params: { hold: (s) => s >= 0 } },
    { name: '只在偏松持有', params: { hold: (s) => s > 0 } },
  ],
  segments: [
    { name: '2018 ~ 2022-06', from: '2018-01-01', to: '2022-06-30' },
    { name: '2022-07 起', from: '2022-07-01', to: '2099-12-31' },
  ],
  notes: ['门槛是看着历史定的,定稿日之前都不算样本外', '2019-04 前没有分布数据,那段只看水温'],
});
