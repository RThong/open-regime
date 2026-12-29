import type { Database } from 'bun:sqlite';
import { openDb, migrate } from '../storage/db';
import { insertMarketSeries } from '../storage/repository';
import { fetchJsccOis, type JsccOisReport } from '../fetchers/jsccOis';

/** 源约 20:12 JST 换新文件,21 点后才算「今天的该有了」(新鲜度探针用,见 daily 的 staleFreshnessProbes) */
export const JSCC_POSTED_HOUR_JST = 21;

// 日本连休(新年、黄金周)源会停 5~6 天;再久算停更
const STALE_DAYS = 7;

export type JsccOisResult = { written: number; failed: string[] };

/**
 * 日元 OIS 结算利率(JSCC)→ market_series 的 JSCC_OIS_{期限}(%),按公布日写。没有历史、不可回填 → 每天抓一次攒,
 * 35 档全存(看板目前只用 5 档)。文件约 20:12 JST 换新、留到下个营业日同一时刻,所以次日早上 / 中午那几轮抓到的是前一营业日的。
 * 公布日落后今天超过 STALE_DAYS → 照写(同一天重复写是覆盖)并记失败,提示源可能停更。
 * 直接运行:bun run src/server/jobs/jsccOisSnapshot.ts
 */
export async function updateJsccOis(
  db: Database,
  fetchReport: () => Promise<JsccOisReport> = fetchJsccOis,
  todayUtc: string = new Date().toISOString().slice(0, 10),
): Promise<JsccOisResult> {
  const { date, rates } = await fetchReport();
  const rows = Object.entries(rates).map(([tenor, value]) => ({ seriesId: `JSCC_OIS_${tenor}`, obsDate: date, value }));
  insertMarketSeries(db, rows);

  const lag = (Date.parse(todayUtc) - Date.parse(date)) / 86_400_000;
  const failed = lag > STALE_DAYS ? [`JSCC OIS 最新 ${date},落后 ${lag} 天,源可能停更`] : [];

  return { written: rows.length, failed };
}

if (import.meta.main) {
  const db = openDb();
  migrate(db);
  const r = await updateJsccOis(db);
  db.close();
  console.log(`JSCC 日元 OIS:写入 ${r.written} 行${r.failed.length ? `;问题:${r.failed.join('; ')}` : ''}`);
}
