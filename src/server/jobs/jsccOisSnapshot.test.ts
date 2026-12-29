import { expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { migrate } from '../storage/db';
import { getMarketSeries } from '../storage/repository';
import { updateJsccOis } from './jsccOisSnapshot';

function report(date: string, rate = 1) {
  return async () => ({ date, rates: { '1M': rate, '10Y': rate + 1 } });
}

it('按公布日写 JSCC_OIS_{期限},同一天重跑覆盖;连休不算问题,落后超过 7 天照写但记失败', async () => {
  const db = new Database(':memory:');
  migrate(db);

  expect(await updateJsccOis(db, report('2026-12-30'), '2026-12-30')).toEqual({ written: 2, failed: [] });
  expect((await updateJsccOis(db, report('2026-12-30', 2), '2027-01-05')).failed).toEqual([]);
  expect(getMarketSeries(db, 'JSCC_OIS_1M')).toEqual([{ date: '2026-12-30', value: 2 }]);
  expect(getMarketSeries(db, 'JSCC_OIS_10Y')).toEqual([{ date: '2026-12-30', value: 3 }]);

  expect((await updateJsccOis(db, report('2026-12-30'), '2027-01-07')).failed).toEqual([
    'JSCC OIS 最新 2026-12-30,落后 8 天,源可能停更',
  ]);
  db.close();
});
