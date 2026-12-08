import { expect, test } from 'bun:test';
import { quarterStarts, ratesOn } from './backtest';

test('多起点:每个季度第一个决定日,离末尾不足一年的不要', () => {
  const dates = ['2020-01-02', '2020-02-03', '2020-04-01', '2020-04-02', '2020-07-01', '2020-10-01', '2021-07-01'];
  // 2020-07-01 离末尾正好一年(365 天)算;2020-10-01、2021-07-01 不足
  expect(quarterStarts(dates).map((i) => dates[i])).toEqual(['2020-01-02', '2020-04-01', '2020-07-01']);
});

test('ratesOn:取当天或之前最近的利率,早于第一个点抛错', () => {
  const pts = [
    { date: '2020-01-02', value: 1 },
    { date: '2020-01-06', value: 2 },
  ];
  expect(ratesOn(pts, ['2020-01-02', '2020-01-03', '2020-01-06', '2020-02-01'])).toEqual([1, 1, 2, 2]);
  expect(() => ratesOn(pts, ['2020-01-01'])).toThrow();
});
