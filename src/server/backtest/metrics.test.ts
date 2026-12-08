import { expect, test } from 'bun:test';
import type { EquityPoint } from './engine';
import { metrics, periodsPerYear, segment } from './metrics';

test('CAGR:1 年翻倍 → 100%', () => {
  // 252 根,净值从 1 到 2
  const eq: EquityPoint[] = Array.from({ length: 253 }, (_, i) => ({ date: `d${i}`, value: 1 * 2 ** (i / 252) }));
  expect(metrics(eq, 252).cagr).toBeCloseTo(1.0, 3);
});

test('MDD:峰值 1.5 回落到 1.2 → -20%', () => {
  const eq: EquityPoint[] = [1, 1.5, 1.2, 1.3].map((v, i) => ({ date: `d${i}`, value: v }));
  expect(metrics(eq, 252).mdd).toBeCloseTo(-0.2, 6);
});

test('年化频率按实际日期跨度:每天一根 ≈ 365', () => {
  const eq = Array.from({ length: 366 * 2 }, (_, i) => ({
    date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
    value: 1,
  }));
  expect(periodsPerYear(eq)).toBeCloseTo(365.25, 0);
});

test('分段从 from 之前最后一个点起算;from 在全部数据之后 = 没有', () => {
  const eq = ['2017-12-29', '2018-01-02', '2018-01-03'].map((date, i) => ({ date, value: 1 + i }));
  expect(segment(eq, '2018-01-01')?.map((e) => e.date)).toEqual(['2017-12-29', '2018-01-02', '2018-01-03']);
  expect(segment(eq, '2018-01-03')?.map((e) => e.date)).toEqual(['2018-01-02', '2018-01-03']);
  expect(segment(eq, '2019-01-01')).toBeUndefined();
  expect(segment(eq, '2018-01-01', '2018-01-02')?.map((e) => e.date)).toEqual(['2017-12-29', '2018-01-02']);
});
