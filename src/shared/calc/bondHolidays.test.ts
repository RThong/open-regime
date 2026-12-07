import { expect, test } from 'bun:test';
import { isBondHoliday } from './bondHolidays';

test('债市休市日:浮动节日、复活节、周末顺延、和纽交所不同的日子', () => {
  const yes = [
    '2019-04-19',
    '2022-04-15',
    '2026-04-03',
    '2020-07-03',
    '2021-12-24',
    '2022-06-20',
    '2026-10-12',
    '2026-11-11',
    '2026-11-26',
    '2018-12-05',
  ];
  // 元旦 / 退伍军人节落周六不补;六月节 2022 前不休;感恩节次日照常
  const no = ['2021-12-31', '2023-11-10', '2021-06-18', '2026-11-27', '2026-04-06'];
  expect(yes.filter((d) => !isBondHoliday(d))).toEqual([]);
  expect(no.filter(isBondHoliday)).toEqual([]);
});
