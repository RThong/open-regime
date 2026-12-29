import { expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { migrate } from '../storage/db';
import { getMarketSeries } from '../storage/repository';
import { backfillDtccJpyOis } from './dtccJpyOisBackfill';

function trades(date: string, rates: number[], tenor: '1Y' | '10Y' = '1Y') {
  return rates.map((rate, i) => ({ id: `${date}-${tenor}-${i}`, tenor, date, rate }));
}

it('当天 ≥3 笔取中位数;撤销(可能在后几天的文件里)剔掉;不写截止日之后;没文件的天不收补报;失败的天报出来', async () => {
  const files: Record<string, { trades: ReturnType<typeof trades>; cancelled: string[] }> = {
    '2026-12-23': {
      trades: [...trades('2026-12-23', [1, 2, 9, 99]), ...trades('2026-12-23', [3, 3], '10Y')],
      cancelled: [],
    },
    '2026-12-24': { trades: trades('2025-01-03', [5, 5, 5]), cancelled: ['2026-12-23-1Y-3'] },
    '2026-12-29': { trades: trades('2026-12-29', [7, 7, 7]), cancelled: [] },
  };
  const db = new Database(':memory:');
  migrate(db);

  const r = await backfillDtccJpyOis(
    db,
    async (d) => {
      if (d === '2026-12-25') throw new Error('超时');
      // 保留期内其余日子:有文件、没成交
      const empty = d > '2025-01-08' && d < '2026-12-25' ? { trades: [], cancelled: [] } : null;
      return files[d] ?? empty;
    },
    { from: '2024-12-24', today: '2026-12-29' },
  );

  // 2 年前的 = 源已不保留,不算;12-26 / 27 = 该有却缺;28 起还没到发布时间
  expect(r.written).toBe(1);
  expect(r.failed.map((f) => f.slice(0, 10))).toEqual(['2026-12-25', '2026-12-26', '2026-12-27']);
  expect(r.pending[0]).toBe('2026-12-28');
  expect(getMarketSeries(db, 'DTCC_JPY_OIS_1Y')).toEqual([{ date: '2026-12-23', value: 2 }]);
  expect(getMarketSeries(db, 'DTCC_JPY_OIS_10Y')).toEqual([]);
  db.close();
});

it('重跑:新读到撤销后不够笔数的天删旧点,没拿到文件的天保留', async () => {
  const db = new Database(':memory:');
  migrate(db);
  const all = ['2026-12-22', '2026-12-23', '2026-12-24'];
  const run = (days: string[], cancelled: string[] = []) =>
    backfillDtccJpyOis(db, async (d) => (days.includes(d) ? { trades: trades(d, [1, 2, 3]), cancelled } : null), {
      from: '2026-12-22',
      today: '2026-12-29',
    });
  const dates = () => getMarketSeries(db, 'DTCC_JPY_OIS_1Y').map((p) => p.date);

  await run(all);
  expect(dates()).toEqual(all);
  await run(['2026-12-23', '2026-12-24'], ['2026-12-24-1Y-0']);
  expect(dates()).toEqual(['2026-12-22', '2026-12-23']);
  db.close();
});
