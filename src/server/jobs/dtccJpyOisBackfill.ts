import type { Database } from 'bun:sqlite';
import { openDb, migrate } from '../storage/db';
import { deleteMarketSeriesDates, insertMarketSeries } from '../storage/repository';
import { fetchDtccJpyOisDay } from '../fetchers/dtccJpyOis';
import { percentile } from '../../shared/calc/stats';

// JSCC 从 2026-12-29 起每天存(jsccOisSnapshot),这里只补它之前的:写到前一天为止
const LAST_DATE = '2026-12-28';
// 晚报 / 撤销会出现在后几天的文件里
const TAIL_DAYS = 7;
// 源约留 2 年,过期的回 403。⚠️ 过期不连续:2026-12-29 逐天查过,2024-12-02~26 的工作日已没、周末和 12-25 的还在,
// 所以不能拿「最早拿到的那份」当保留期起点;2 年以内(留 10 天余量)一天不缺
const FROM = '2024-12-01';
const RETAINED_DAYS = 720;
// 一天少于这么多笔不出点:一两笔的中位数会被离谱单带走
const MIN_TRADES = 3;
const CONCURRENCY = 12;
const DAY_MS = 86_400_000;

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(iso) + n * DAY_MS).toISOString().slice(0, 10);
}

function calendarDays(from: string, to: string): string[] {
  const n = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
  return Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/** pending = 尾部还没发布的披露文件(最近几天的撤销 / 晚报要等它们,发布后再跑一次)。 */
export type JpyOisBackfillResult = { written: number; failed: string[]; pending: string[] };

/**
 * 日元 OIS 1Y / 10Y 的历史(DTCC 成交)→ market_series 的 DTCC_JPY_OIS_{1Y,10Y},值 = 当天即期起息成交固定利率的中位数(%)。
 * 一次性回填、不进 daily;和 JSCC 口径不同(全天成交中位数 vs 15:02 结算价)→ 分开存、图上分开标。
 * 直接运行:bun run src/server/jobs/dtccJpyOisBackfill.ts(约 750 个文件,5 分钟左右;可重跑:覆盖旧值,
 * 文件拿到了但已不够笔数的天删掉旧点,没拿到文件的天不动)
 */
export async function backfillDtccJpyOis(
  db: Database,
  fetchDay: typeof fetchDtccJpyOisDay = fetchDtccJpyOisDay,
  { from = FROM, lastDate = LAST_DATE, today = new Date().toISOString().slice(0, 10) } = {},
): Promise<JpyOisBackfillResult> {
  const days = calendarDays(from, addDays(lastDate, TAIL_DAYS));
  const batches = Array.from({ length: Math.ceil(days.length / CONCURRENCY) }, (_, i) =>
    days.slice(i * CONCURRENCY, (i + 1) * CONCURRENCY),
  );

  // 逐批串行:一次全发会同时开几百个下载
  const results = await batches.reduce<
    Promise<{ day: string; r: PromiseSettledResult<Awaited<ReturnType<typeof fetchDay>>> }[]>
  >(async (acc, batch) => {
    const done = await acc;
    const rs = await Promise.allSettled(batch.map((d) => fetchDay(d)));
    return [...done, ...rs.map((r, i) => ({ day: batch[i], r }))];
  }, Promise.resolve([]));

  const failed = results.flatMap(({ day, r }) =>
    r.status === 'rejected' ? [`${day}: ${(r.reason as Error).message}`] : [],
  );
  const files = results.flatMap(({ day, r }) => (r.status === 'fulfilled' && r.value ? [{ day, ...r.value }] : []));
  const fetched = new Set(files.map((f) => f.day));

  // 403/404 分三种:超出保留期 = 正常;次日 00:15 UTC 才发布、还没到点 = pending;其余 = 该有却缺,算失败
  const absent = results.flatMap(({ day, r }) =>
    r.status === 'fulfilled' && !r.value && day > addDays(today, -RETAINED_DAYS) ? [day] : [],
  );
  const published = (day: string) => day < addDays(today, -1);
  const missing = absent.filter(published).map((day) => `${day}: 源回 403/404(该发布的文件缺失)`);
  const pending = absent.filter((day) => !published(day));
  const cancelled = new Set(files.flatMap((f) => f.cancelled));

  // 成交日自己那天的文件没拿到的不收:只剩后几天补报的几笔,不完整
  const live = files
    .flatMap((f) => f.trades)
    .filter((t) => t.date <= lastDate && fetched.has(t.date) && !cancelled.has(t.id));
  const rows = [...Map.groupBy(live, (t) => `${t.tenor}|${t.date}`).values()]
    .filter((ts) => ts.length >= MIN_TRADES)
    .map((ts) => ({
      seriesId: `DTCC_JPY_OIS_${ts[0].tenor}`,
      obsDate: ts[0].date,
      value: percentile(
        ts.map((t) => t.rate),
        50,
      ),
    }));
  insertMarketSeries(db, rows);

  // 重跑时读到了新的撤销、那天已不够笔数 → 删掉上次写的点。某期限一个点都没算出 = 识别规则可能失效,不删
  Map.groupBy(rows, (r) => r.seriesId).forEach((rs, seriesId) => {
    const priced = new Set(rs.map((r) => r.obsDate));
    deleteMarketSeriesDates(
      db,
      seriesId,
      [...fetched].filter((d) => d <= lastDate && !priced.has(d)),
    );
  });

  return { written: rows.length, failed: [...failed, ...missing], pending };
}

if (import.meta.main) {
  const db = openDb();
  migrate(db);
  const r = await backfillDtccJpyOis(db);
  db.close();
  console.log(`日元 OIS 历史(DTCC):写入 ${r.written} 行;失败 ${r.failed.length} 个文件`);
  r.failed.slice(0, 10).forEach((f) => {
    console.log(`  ${f}`);
  });
  if (r.pending.length) console.log(`尾部 ${r.pending.join('、')} 的文件还没发布,发布后再跑一次以收齐撤销 / 晚报`);
  // 有文件没拉到 = 那天缺点,让 Actions 亮红灯好重跑
  if (r.failed.length || !r.written) process.exit(1);
}
