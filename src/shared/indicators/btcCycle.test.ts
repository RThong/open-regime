import { describe, expect, test } from 'bun:test';
import { btcCycle, closedOnly, type CycleRow, liqAvailable } from './btcCycle';
import { liquidityMarginal } from './liquidityMarginal';

test('流动性可用日:周四发布当天可用;周四休市推到周五;联邦临时关门的周按登记', () => {
  expect(liqAvailable('2025-12-03')).toBe('2025-12-04');
  expect(liqAvailable('2025-11-26')).toBe('2025-11-28');
  expect(liqAvailable('2024-07-03')).toBe('2024-07-05');
  expect(liqAvailable('2025-01-08')).toBe('2025-01-10');
  expect(liqAvailable('2025-12-24')).toBe('2025-12-29');
});

test('只用已收盘日线:当天 UTC 那根丢掉', () => {
  const pts = ['2026-12-06', '2026-12-07', '2026-12-08'].map((date) => ({ date }));
  expect(closedOnly(pts, '2026-12-08').map((p) => p.date)).toEqual(['2026-12-06', '2026-12-07']);
});

// 验收点(研究脚本 final2.ts 的输出)用本机 dev server 实盘数据验;没开就跳过
type Pt = { date: string; value: number };
const api = `http://localhost:${process.env.API_PORT ?? 3000}`;
async function getJson<T>(path: string): Promise<T | undefined> {
  try {
    const res = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(60_000) });
    return res.ok ? ((await res.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}
const [regime, ust] = await Promise.all([
  getJson<{ series: Record<string, Pt[]>; ohlc: Record<string, { time: string; close: number }[]> }>('/api/regime'),
  getJson<{ series: Record<string, Pt[]> }>('/api/yield-curve?source=treasury&history=full'),
]);
const live = !!regime?.ohlc?.btc?.length && !!ust?.series['1Y']?.length;
const rows = live
  ? btcCycle({
      btc: closedOnly(regime.ohlc.btc.map((b) => ({ date: b.time, value: b.close }))),
      aviv: regime.series.btcAviv,
      density: regime.series.btcSupplyDensity,
      liq: liquidityMarginal({
        reserves: regime.series.reserves,
        repo: regime.series.repoUsage ?? [],
        sofr: regime.series.sofr ?? [],
        iorb: regime.series.iorb ?? [],
        y1: ust.series['1Y'],
        y10: ust.series['10Y'] ?? [],
      }),
    })
  : [];
function trade(d: string) {
  const r = rows.find((x) => x.date === d);
  return r?.trade && [r.trade.from, r.trade.to];
}

/** 固定币数记账(买入后不再平衡):收盘成交,单边 0.1% */
function equity(rs: CycleRow[]) {
  return rs.reduce(
    (s, r) => {
      const eq = s.cash + s.coins * r.close;
      const want = ((r.tranche / 3) * eq) / r.close;
      const dq = r.trade ? want - s.coins : 0;
      const cash = s.cash - dq * r.close - Math.abs(dq) * r.close * 0.001;
      const coins = s.coins + dq;
      return { cash, coins, eq: cash + coins * r.close };
    },
    { cash: 1, coins: 0, eq: 1 },
  );
}

describe.skipIf(!live)('验收点(实盘数据)', () => {
  test('两轮大底分批:2018-12-07 ①、2019-03-01 ②、2019-04-04 ③;2022-12-01 ①、2023-01-05 ②、2023-01-15 ③', () => {
    expect(trade('2018-12-07')).toEqual([0, 1]);
    expect(trade('2019-03-01')).toEqual([1, 2]);
    expect(trade('2019-04-04')).toEqual([2, 3]);
    expect(trade('2022-12-01')).toEqual([0, 1]);
    expect(trade('2023-01-05')).toEqual([1, 2]);
    expect(trade('2023-01-15')).toEqual([2, 3]);
  });

  test('离场:2024-05-02 流动性红、2025-08-31 跌破 100 日线(2025-10 顶之前)、2026-11-07 跌破 100 日线', () => {
    expect(trade('2024-05-02')).toEqual([3, 0]);
    expect(trade('2025-08-31')).toEqual([3, 0]);
    expect(trade('2026-11-07')).toEqual([3, 0]);
  });

  test('2026-06 AVIV 只擦过 0.6:不抄底', () => {
    expect(rows.filter((r) => r.date >= '2026-01-01' && r.trade?.to === 1)).toEqual([]);
  });

  test('风险提示:2021-04-20 / 2021-11-20 / 2024-04-15 三项全亮(顶后破位确认);2025-10 顶只亮估值高;2026-12-07 不亮', () => {
    const risk = (d: string) => rows.find((x) => x.date === d)?.risk;
    expect([risk('2021-04-20'), risk('2021-11-20'), risk('2024-04-15')]).toEqual([3, 3, 3]);
    expect(risk('2025-10-06')).toBe(1);
    expect(risk('2026-12-07')).toBe(0);
  });

  test('2018 起连续运行截取净值 ≈ 19.17(固定币数、单边 0.1%)', () => {
    const before = equity(rows.filter((r) => r.date <= '2018-01-01')).eq;
    const all = equity(rows.filter((r) => r.date <= '2026-12-06')).eq;
    expect(all / before).toBeCloseTo(19.17, 1);
  });
});
