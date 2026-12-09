import { describe, expect, test } from 'bun:test';
import { btcCycle, CYCLE, closedOnly, type CycleRow, holdOn, liqAvailable } from './btcCycle';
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

test('细带保持:亮过之后再撑 n − 1 天,不往前亮', () => {
  const f = [false, true, false, false, false, true, false];
  expect(holdOn(f, 3)).toEqual([false, true, true, true, false, true, true]);
});

test('链上停更:AVIV 断供超过 2 天后不再凭旧值累计便宜天数', () => {
  const day = (k: number) => new Date(Date.UTC(2020, 0, 1) + k * 86_400_000).toISOString().slice(0, 10);
  const btc = Array.from({ length: 120 }, (_, k) => ({ date: day(k), value: 100 }));
  // AVIV 只到第 59 天,一直 0.5(便宜)
  const aviv = btc.slice(0, 60).map((p) => ({ date: p.date, value: 0.5 }));
  const rows = btcCycle({ btc, aviv, density: [], liq: [] });

  // 第 k 天用 k − 1 的点;第 62 天用的点旧 2 天仍算,第 63 天起断
  expect(rows[62].cheapDays).toBe(62);
  expect(rows[63].cheapDays).toBe(0);
  expect(rows[100].aviv).toBeUndefined();
});

describe('风险提示的 SOPR 门槛(合成数据)', () => {
  // 500 天价格一路新高、AVIV 恒为 2(估值高);SOPR 平时 1.01,第 200 天一根尖峰
  const day = (k: number) => new Date(Date.UTC(2020, 0, 1) + k * 86_400_000).toISOString().slice(0, 10);
  const btc = Array.from({ length: 500 }, (_, k) => ({ date: day(k), value: 100 + k }));
  const aviv = btc.map((p) => ({ date: p.date, value: 2 }));
  const sopr = (peak: number, at = 200) => btc.map((p, k) => ({ date: p.date, value: k === at ? peak : 1.01 }));
  const risk = (peak: number, k: number, at = 200) =>
    btcCycle({ btc, aviv, density: [], liq: [], sopr: sopr(peak, at) })[k].risk;

  test('前峰 1.06、近 30 天只到 1.01 → 背离亮;前峰 1.03 不够高 → 不亮', () => {
    expect(risk(1.06, 450)).toBe(1);
    expect(risk(1.03, 450)).toBe(0);
  });

  test('尖峰还在近 30 天里不算背离', () => {
    expect(risk(1.06, 450, 430)).toBe(0);
  });

  test('SOPR 停更(近 30 天缺点)不判背离', () => {
    // 平时 1.05、前峰 1.06:有数据时近期峰不够矮、不背离;第 410 天起断供,旧实现会把缺的天当「近期峰很矮」判成背离
    const hot = btc.map((p, k) => ({ date: p.date, value: k === 200 ? 1.06 : 1.05 }));
    const run = (pts: typeof hot) => btcCycle({ btc, aviv, density: [], liq: [], sopr: pts })[450].risk;
    expect(run(hot)).toBe(0);
    expect(run(hot.filter((p) => p.date < day(410)))).toBe(0);
  });

  test('旧门槛只看估值高:没有 SOPR 也亮', () => {
    expect(btcCycle({ btc, aviv, density: [], liq: [] }, { ...CYCLE, riskGate: 'aviv' })[100].risk).toBe(1);
  });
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
      sopr: regime.series.btcSthSopr,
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

  test('风险提示(SOPR 门槛):2021 两个顶后档位 3;2025-10 顶档位 1(细带不亮);2024-03 / 04 没有背离为 0;2026-12-07 为 0', () => {
    const risk = (d: string) => rows.find((x) => x.date === d)?.risk;
    expect([risk('2021-04-20'), risk('2021-11-20')]).toEqual([3, 3]);
    expect(risk('2025-10-06')).toBe(1);
    expect(1).toBeLessThan(CYCLE.riskShow);
    expect([risk('2024-03-13'), risk('2024-04-15')]).toEqual([0, 0]);
    expect(risk('2026-12-07')).toBe(0);
  });

  test('2018 起连续运行截取净值 ≈ 19.17(固定币数、单边 0.1%)', () => {
    const before = equity(rows.filter((r) => r.date <= '2018-01-01')).eq;
    const all = equity(rows.filter((r) => r.date <= '2026-12-06')).eq;
    expect(all / before).toBeCloseTo(19.17, 1);
  });
});
