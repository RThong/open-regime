import { expect, test } from 'bun:test';
import type { Run } from './backtest';
import { compareRuns } from './compare';
import { type Decision, runPortfolio } from './engine';

const dates = ['d0', 'd1', 'd2', 'd3', 'd4'];
const px = { A: [100, 110, 99, 120, 120] };
function run(name: string, ws: number[]): Run {
  const d: Decision[] = ws.map((w, i) => ({ date: dates[i], w: { A: w } }));
  return { name, exec: 'close', ...runPortfolio(d, px, { exec: 'close', costBps: 0 }) };
}

test('分歧段:持仓不同的连续几天归一段,段贡献连乘 × 残差 = 全程净值比', () => {
  const main = run('主', [1, 1, 1, 1, 1]);
  const v = run('变', [1, 0, 0, 1, 1]); // d1 收盘卖、d3 收盘买回:错过 d2、d3 两天
  const c = compareRuns(v, main);

  expect(c.segments).toHaveLength(1);
  expect(c.segments[0]).toMatchObject({ from: 'd1', to: 'd3', days: 2, variant: { A: 0 }, main: { A: 1 } });
  expect(c.segments[0].rMain).toBeCloseTo(120 / 110 - 1);
  expect(c.segments[0].contrib).toBeCloseTo(110 / 120 - 1);
  expect((1 + c.segments[0].contrib) * (1 + c.residual)).toBeCloseTo(1 + c.total);
  expect(c.onlyVariant.map((f) => f.signalDate)).toEqual(['d1', 'd3']);
  expect(c.onlyMain).toEqual([]);
});
