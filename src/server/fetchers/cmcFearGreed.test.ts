import { expect, test } from 'bun:test';
import { parseCmcFng } from './cmcFearGreed';

const ok = { error_code: '0', error_message: 'SUCCESS' };

test('UTC 0 点的点标前一天(= 前一天收盘),盘中点标当天', () => {
  const body = {
    status: ok,
    data: {
      dataList: [
        { score: 45, timestamp: '1688083200' }, // 2023-06-30 00:00Z
        { score: 4, timestamp: '1796625490' }, // 2026-12-07 06:38Z
      ],
    },
  };
  expect(parseCmcFng(body)).toEqual([
    { date: '2023-06-29', value: 45 },
    { date: '2026-12-07', value: 4 },
  ]);
});

test('源报错 / 空表 / 超范围 / 非整数 / 同日两值都抛', () => {
  const one = (score: number) => ({ status: ok, data: { dataList: [{ score, timestamp: '1688083200' }] } });
  expect(() => parseCmcFng({ status: { error_code: '500', error_message: 'x' } })).toThrow();
  expect(() => parseCmcFng({ status: ok, data: { dataList: [] } })).toThrow();
  expect(() => parseCmcFng(one(101))).toThrow();
  expect(() => parseCmcFng(one(4.5))).toThrow();
  expect(() =>
    parseCmcFng({
      status: ok,
      data: {
        dataList: [
          { score: 1, timestamp: '1688090000' },
          { score: 2, timestamp: '1688091000' },
        ],
      },
    }),
  ).toThrow();
});
