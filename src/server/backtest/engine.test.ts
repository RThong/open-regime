import { expect, test } from 'bun:test';
import { type Decision, priceTable, runPortfolio, type Weights } from './engine';

const days = ['d0', 'd1', 'd2', 'd3'];
function decisions(ws: Weights[]): Decision[] {
  return ws.map((w, i) => ({ date: days[i], w }));
}
const free = { costBps: 0 };

test('close:第 t 天目标一变就按 t 收盘成交,吃 t→t+1 收益', () => {
  const px = { A: [100, 110, 121, 121] };
  const r = runPortfolio(decisions([{ A: 1 }, { A: 1 }, { A: 1 }, { A: 1 }]), px, { exec: 'close', ...free });

  expect(r.equity.map((e) => e.value)).toEqual([1, 1.1, 1.21, 1.21]);
  expect(r.fills.map((f) => f.date)).toEqual(['d0']);
});

test('nextClose:下一根收盘才成交,等待那天仍持旧仓(这里是现金)', () => {
  const px = { A: [100, 110, 121, 121] };
  const r = runPortfolio(decisions([{ A: 1 }, { A: 1 }, { A: 1 }, { A: 1 }]), px, { exec: 'nextClose', ...free });

  expect(r.equity[1].value).toBe(1);
  expect(r.equity[2].value).toBeCloseTo(1.1);
  expect(r.fills[0]).toMatchObject({ signalDate: 'd0', date: 'd1' });
});

test('目标不变就不调仓:半仓、价格 100 → 200 → 100,持仓漂移后净值回到 1(每天再平衡是 1.125)', () => {
  const px = { A: [100, 200, 100] };
  const r = runPortfolio(decisions([{ A: 0.5 }, { A: 0.5 }, { A: 0.5 }]), px, { exec: 'close', ...free });

  expect(r.equity.at(-1)?.value).toBeCloseTo(1);
  expect(r.fills).toHaveLength(1);
});

test('成本按实际买卖金额收单边:100% A → 80% A 只卖 20%,现金不另收', () => {
  const px = { A: [100, 100, 100] };
  const r = runPortfolio(decisions([{ A: 1 }, { A: 0.8 }, { A: 0.8 }]), px, { exec: 'close', costBps: 10 });

  expect(r.fills[0].cost).toBeCloseTo(0.001); // 现金 → 100% A
  expect(r.fills[1].cost).toBeCloseTo(0.2 * 0.999 * 0.001);
});

test('期末那天的新指令在 nextClose 下没机会成交,不计', () => {
  const px = { A: [100, 100, 100] };
  const r = runPortfolio(decisions([{}, {}, { A: 1 }]), px, { exec: 'nextClose', ...free });

  expect(r.fills).toHaveLength(0);
});

test('缺价格直接报错,不静默跳过', () => {
  expect(() => priceTable({ A: [{ date: 'd0', value: 1 }] }, ['A'], ['d0', 'd1'])).toThrow('A 缺 d1');
});

test('cashRate:现金按前一天利率 ACT/360 计息,隔周末按 3 天', () => {
  const ds = ['2020-01-03', '2020-01-06', '2020-01-07'];
  const d: Decision[] = ds.map((date) => ({ date, w: {} }));
  const r = runPortfolio(d, {}, { exec: 'close', ...free, cashRate: [3.6, 7.2, 0] });

  expect(r.equity[1].value).toBeCloseTo(1 + 0.036 * (3 / 360));
  expect(r.equity[2].value).toBeCloseTo((1 + 0.036 * (3 / 360)) * (1 + 0.072 / 360));
});
