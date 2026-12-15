import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { migrate } from '../storage/db';
import { getMarketSeries } from '../storage/repository';
import type { SaxoFxoReport } from '../fetchers/saxoFxo';
import { updateSaxoFxVol } from './saxoFxVolSnapshot';

function tenors(base: number) {
  return { '1w': base, '1m': base + 1, '3m': base + 2, '6m': base + 3, '9m': base + 4, '1y': base + 5 };
}
function report(date: string): SaxoFxoReport {
  return {
    date,
    atm: new Map([
      ['USDJPY', tenors(7)],
      ['EURUSD', tenors(6)],
    ]),
    rr25: new Map([['USDJPY', tenors(-2)]]),
  };
}

function freshDb() {
  const db = new Database(':memory:');
  migrate(db);
  return db;
}

describe('updateSaxoFxVol', () => {
  it('按页头报价日写 SAXO_{PAIR}_{ATM|RR25}_{TENOR},所有货币对都存', async () => {
    const db = freshDb();
    const r = await updateSaxoFxVol(db, async () => report('2026-12-15'), '2026-12-15');

    expect(r).toEqual({ written: 18, failed: [] });
    expect(getMarketSeries(db, 'SAXO_USDJPY_ATM_1M')).toEqual([{ date: '2026-12-15', value: 8 }]);
    expect(getMarketSeries(db, 'SAXO_USDJPY_RR25_6M')).toEqual([{ date: '2026-12-15', value: 1 }]);
    expect(getMarketSeries(db, 'SAXO_EURUSD_ATM_1Y')).toEqual([{ date: '2026-12-15', value: 11 }]);
    db.close();
  });

  it('连休几天没更新不算问题;落后超过 5 天照写但记失败', async () => {
    const db = freshDb();

    expect((await updateSaxoFxVol(db, async () => report('2026-12-24'), '2026-12-29')).failed).toEqual([]);
    const stale = await updateSaxoFxVol(db, async () => report('2026-12-15'), '2026-12-22');
    expect(stale.failed).toEqual(['盛宝期权页最新 2026-12-15,落后 7 天,源可能停更']);
    expect(getMarketSeries(db, 'SAXO_USDJPY_ATM_1W').map((p) => p.date)).toEqual(['2026-12-15', '2026-12-24']);
    db.close();
  });
});
