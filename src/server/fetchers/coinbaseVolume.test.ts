import { describe, expect, test } from 'bun:test';
import { dailyVolume } from './coinbaseVolume';

const DAY = 86_400_000;
const START = Date.UTC(2015, 6, 20);
function k(i: number, vol: number): [number, number, number, number, number, number] {
  return [(START + i * DAY) / 1000, 1, 1, 1, 1, vol];
}

describe('dailyVolume', () => {
  // now 落在第 3 天(下标 2)中午:前两天已收盘,第 3 天还在累计
  const now = START + 2 * DAY + 12 * 3_600_000;

  test('BTC → 千 BTC、升序;源新到旧 + 分页边界重复也对;当天那根不出点', () => {
    expect(dailyVolume([k(2, 1), k(1, 2500), k(1, 2500), k(0, 1500)], now)).toEqual([
      { date: '2015-07-20', value: 1.5 },
      { date: '2015-07-21', value: 2.5 },
    ]);
  });

  test('缺一天 / 不从 2015-07-20 开始 / 尾部截短 / 坏值(含 0)/ 重复根量不同 → 抛错', () => {
    expect(() => dailyVolume([k(0, 1), k(2, 1)], now + 2 * DAY)).toThrow('不连续');
    expect(() => dailyVolume([k(1, 1)], now)).toThrow('不连续');
    expect(() => dailyVolume([k(0, 1)], now + 5 * DAY)).toThrow('不是昨天');
    expect(() => dailyVolume([k(0, Number.NaN), k(1, 1)], now)).toThrow('坏行');
    expect(() => dailyVolume([k(0, -1), k(1, 1)], now)).toThrow('坏行');
    expect(() => dailyVolume([k(0, 0), k(1, 1)], now)).toThrow('坏行');
    expect(() => dailyVolume([k(0, 1), k(1, 1), k(1, 2)], now)).toThrow('同一天两个成交量');
  });
});
