import { describe, expect, test } from 'bun:test';
import { btcCycle, liqAvailable } from './btcCycle';
import { liquidityMarginal } from './liquidityMarginal';

test('流动性可用日:周四发布当天可用;周四休市推到周五;联邦临时关门的周按登记', () => {
  expect(liqAvailable('2025-12-03')).toBe('2025-12-04');
  expect(liqAvailable('2025-11-26')).toBe('2025-11-28');
  expect(liqAvailable('2024-07-03')).toBe('2024-07-05');
  expect(liqAvailable('2025-01-08')).toBe('2025-01-10');
  expect(liqAvailable('2025-12-24')).toBe('2025-12-29');
});

// 验收点(研究脚本 scratchpad stage2.ts 的输出)用本机 dev server 实盘数据验;没开就跳过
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
      btc: regime.ohlc.btc.map((b) => ({ date: b.time, value: b.close })),
      sharpe: regime.series.btcSharpe1y,
      aviv: regime.series.btcAviv,
      loss: regime.series.btcRealizedLoss,
      fng: regime.series.cryptoFng,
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
function at(d: string) {
  return rows.find((r) => r.date === d)!;
}

describe.skipIf(!live)('验收点(实盘数据)', () => {
  test('2025 顶:10-06 上升 + 流动性红、半仓;10-17 撤完;11-21 下跌', () => {
    expect(at('2025-10-06')).toMatchObject({ stage: '上升', tags: ['流动性红'], score: 1, pos: 0.5 });
    expect(at('2025-10-17')).toMatchObject({ score: -1, pos: 0 });
    expect(at('2025-11-21')).toMatchObject({ stage: '下跌', pos: 0 });
  });

  test('狂热型顶带过热;2021-11 漏(三票全在、无标签、满仓)', () => {
    expect(['2017-12-17', '2021-04-14', '2024-03-14'].every((d) => at(d).tags.includes('过热'))).toBe(true);
    expect(at('2021-11-10')).toMatchObject({ stage: '上升', tags: [], pos: 1 });
  });

  test('2018-01 ~ 2026-12-07 分档回测净值 10.61(次日生效、单边 0.1%)', () => {
    const ds = rows.filter((r) => r.date >= '2018-01-01' && r.date <= '2026-12-07');
    const { eq } = ds.slice(0, -1).reduce(
      (s, r, i) => {
        const w = r.pos ?? 0;
        const fee = 1 - 0.001 * Math.abs(w - s.pos);
        return { pos: w, eq: s.eq * fee * (1 + w * (ds[i + 1].close / r.close - 1)) };
      },
      { pos: 0, eq: 1 },
    );
    expect(eq).toBeCloseTo(10.61, 1);
  });
});
