import type { Database } from 'bun:sqlite';
import { openDb, migrate } from '../storage/db';
import { insertMarketSeries } from '../storage/repository';
import { fetchSaxoFxo, SAXO_TENORS, type SaxoFxoReport, type SaxoTable } from '../fetchers/saxoFxo';

// 页面只在伦敦工作日更新(圣诞 / 新年连休可能停 3~4 天);再久算停更
const STALE_DAYS = 5;

/** 平值 / 风险逆转两张表 → market_series 的 SAXO_{PAIR}_{ATM|RR25}_{TENOR}(%,风险逆转是波动率点)。 */
export function saxoSeriesId(pair: string, kind: 'ATM' | 'RR25', tenor: string): string {
  return `SAXO_${pair}_${kind}_${tenor.toUpperCase()}`;
}

function rowsOf(table: SaxoTable, kind: 'ATM' | 'RR25', date: string) {
  return [...table].flatMap(([pair, byTenor]) =>
    SAXO_TENORS.map((t) => ({ seriesId: saxoSeriesId(pair, kind, t), obsDate: date, value: byTenor[t] })),
  );
}

export type SaxoFxVolResult = { written: number; failed: string[] };

/**
 * 盛宝场外外汇期权报价页(平值隐含波动率 + 25Δ 风险逆转)→ 按页头报价日写库。没有历史、不可回填 → 每天抓一次攒。
 * 全部 11 个货币对都存:源只往后攒,哪天想看欧元再补就补不回来了(看板目前只用 USDJPY)。
 * 页头日期落后今天(UTC)超过 STALE_DAYS → 照写(同一天重复写是覆盖,无害)并记失败,提示源可能停更。
 * 直接运行:bun run src/server/jobs/saxoFxVolSnapshot.ts
 */
export async function updateSaxoFxVol(
  db: Database,
  fetchReport: () => Promise<SaxoFxoReport> = fetchSaxoFxo,
  todayUtc: string = new Date().toISOString().slice(0, 10),
): Promise<SaxoFxVolResult> {
  const report = await fetchReport();
  const rows = [...rowsOf(report.atm, 'ATM', report.date), ...rowsOf(report.rr25, 'RR25', report.date)];
  insertMarketSeries(db, rows);

  const lag = (Date.parse(todayUtc) - Date.parse(report.date)) / 86_400_000;
  const failed = lag > STALE_DAYS ? [`盛宝期权页最新 ${report.date},落后 ${lag} 天,源可能停更`] : [];

  return { written: rows.length, failed };
}

if (import.meta.main) {
  const db = openDb();
  migrate(db);
  const r = await updateSaxoFxVol(db);
  db.close();
  console.log(`盛宝外汇期权:写入 ${r.written} 行${r.failed.length ? `;问题:${r.failed.join('; ')}` : ''}`);
}
