import { Hono } from 'hono';
import { resolve } from 'node:path';
import { createSwrCache } from '../swrCache';
import { createFredFetcher } from '../fetchers/fred';
import { preferLive, type Point } from '../analytics/regime';
import { FROM_SOURCE, HISTORY_START_DATE, PROJECT_ROOT } from '../config';
import { openDb } from '../storage/db';
import { getMarketSeries } from '../storage/repository';
import {
  ERIS_OIS_TENORS,
  CREDIT_RATING,
  CREDIT_TERM,
  computeBeiCurve,
  AI_CDS,
  cdsPriceToSpreadBp,
  dropLowPrints,
  JPY_CDS,
  USD_CDS,
} from '../analytics/rateCurves';
import { fetchJgbCurve } from '../fetchers/mofJgb';
import {
  fetchTreasuryCurve,
  fetchTreasuryRealCurve,
  UST_FIRST_YEAR,
  UST_REAL_FIRST_YEAR,
  UST_TENORS,
  UST_REAL_TENORS,
} from '../fetchers/usTreasuryPar';

type CurveBody = {
  tenors: string[];
  series: Record<string, Point[]>;
  unavailable: string[];
  /** 本次现拉失败、沿用上一份成功数据顶上的期限(见 fillFromPrev)。 */
  fallback?: string[];
};

/**
 * 信用利差曲线(ICE BofA 评级 / 期限梯队):FRED 读时现拉 + 库里的长历史合并(现拉优先,见 preferLive)。
 * FRED 只留最近 3 年,更早的只在库里(daily 的 credit_spread 组镜像,见 jobs/creditSpreadSnapshot)。
 * 单序列现拉失败(FRED key 缺 / 序列 404)→ 只用库里的;两边都没有才归入 unavailable。
 * 值已是百分点,原样透传。服务端缓存见下方 liveCaches(swrCache)。
 */
async function buildFredCurve(pairs: { tenor: string; series: string }[]): Promise<CurveBody> {
  const fred = createFredFetcher({ apiKey: process.env.FRED_API_KEY ?? '' });
  const settled = await Promise.allSettled(pairs.map((p) => fred.fetchSeries(p.series, HISTORY_START_DATE)));
  const db = openDb();
  const stored = pairs.map((p) => getMarketSeries(db, p.series));
  db.close();

  const series: Record<string, Point[]> = {};
  const unavailable: string[] = [];
  settled.forEach((s, i) => {
    const { tenor } = pairs[i];
    const live = s.status === 'fulfilled' ? s.value.map((r) => ({ date: r.obsDate, value: r.value })) : [];
    const merged = preferLive(live, stored[i]);
    if (merged.length) series[tenor] = merged;
    else unavailable.push(tenor);
  });

  return { tenors: pairs.map((p) => p.tenor), series, unavailable };
}

// 财政部现拉失败 → 记日志并当作全部期限无数据(空对象)。
function warnUstFailed(e: unknown): Record<string, Point[]> {
  console.warn(`[yield-curve] 财政部曲线现拉失败: ${(e as Error).message}`);
  return {};
}

/**
 * 美债收益曲线(名义 / TIPS 实际):美国财政部每日曲线直发源(当天出,比 FRED DGS / DFII 快 1-2 天;FRED 本就搬这份)。
 * 按年拉 HISTORY_START_DATE 的年份 → 今年并行;任一年失败整体抛,这里兜成「全部期限 unavailable」(再由 fillFromPrev 沿用上次)。
 * 在这里兜而不交给 swrCache 的 load:那边冷启动无快照时只能给出空 tenors,这里知道固定档位。
 * 读时现拉、不落库;服务端缓存见下方 liveCaches(swrCache)。
 */
async function buildUst(fetchCurve: () => Promise<Record<string, Point[]>>, tenors: string[]): Promise<CurveBody> {
  const series = await fetchCurve().catch(warnUstFailed);

  const avail = Object.fromEntries(tenors.flatMap((t) => (series[t]?.length ? [[t, series[t]]] : [])));
  const unavailable = tenors.filter((t) => !series[t]?.length);

  return { tenors, series: avail, unavailable };
}

// 从 market_series 读一组 (label→symbol),按 xform 转值;缺行的 label 进 unavailable。
// xform 逐名给(缺省恒等):如 CDS 各名票息不同。clean = 换算后对整条序列再过一遍(如剔离群成交)。
// before = 另一条序列,只取它早于 symbol 第一天的部分接在前面(如 DTCC 成交回填 ICE 开始存数之前的历史)。
function buildFromDb(
  pairs: {
    label: string;
    symbol: string;
    before?: string;
    xform?: (v: number) => number;
    clean?: (pts: Point[]) => Point[];
  }[],
): CurveBody {
  const db = openDb();
  try {
    // 一次查库,再声明式拆成 series(有数据)/ unavailable(缺数据)两组。
    const fetched = pairs.map((p) => {
      const main = getMarketSeries(db, p.symbol);
      const first = main[0]?.date ?? '9999-12-31';
      const head = p.before ? getMarketSeries(db, p.before).filter((r) => r.date < first) : [];
      return {
        label: p.label,
        xform: p.xform ?? ((v: number) => v),
        clean: p.clean ?? ((pts: Point[]) => pts),
        rows: [...head, ...main],
      };
    });
    const series = Object.fromEntries(
      fetched
        .filter((f) => f.rows.length)
        .map((f) => [
          f.label,
          // xform 无解(NaN,如 CDS 价 ≤ 回收价)的点丢掉,不吐 null 给前端
          f.clean(
            f.rows.map((r) => ({ date: r.date, value: f.xform(r.value) })).filter((p) => Number.isFinite(p.value)),
          ),
        ]),
    );
    const unavailable = fetched.filter((f) => !f.rows.length).map((f) => f.label);
    return { tenors: pairs.map((p) => p.label), series, unavailable };
  } finally {
    db.close();
  }
}

// BEI 通胀曲线:各档 财政部名义 − 财政部 TIPS 实际,现算(见 computeBeiCurve)。
// 两腿同源同日发布,日期天然对齐;任一腿整体抛 → 该腿为空,computeBeiCurve 把五档都归入 unavailable。
// startYear 缺省 = 全站起点;长历史版两腿都从 TIPS 有数那年起(名义腿再往前也配不上)。
async function buildBei(startYear?: number): Promise<CurveBody> {
  const nominalLeg = () => fetchTreasuryCurve(undefined, undefined, startYear).catch(warnUstFailed);
  const realLeg = () => fetchTreasuryRealCurve(undefined, undefined, startYear).catch(warnUstFailed);
  // 长历史版两腿各二十多年,同时拉会让财政部那边一次挨十几个请求(实测整条失败过),改成先后拉
  const [nominal, real] =
    startYear === undefined ? await Promise.all([nominalLeg(), realLeg()]) : [await nominalLeg(), await realLeg()];

  return computeBeiCurve(
    UST_REAL_TENORS.map((tenor) => ({ tenor, nominal: nominal[tenor] ?? null, real: real[tenor] ?? null })),
  );
}

// JGB 收益曲线(MOF 官方 CSV,源头全历史,15 档含 2Y;2026-12-03 前只给 2018 起)。缺档进 unavailable。
async function buildJgb(): Promise<CurveBody> {
  const c = await fetchJgbCurve(FROM_SOURCE);
  const unavailable = c.tenors.filter((t) => !c.series[t]?.length);
  return { tenors: c.tenors, series: c.series, unavailable };
}

// Eris 的 FairCoupon 已是百分点 → 恒等 xform。
function buildOis(): CurveBody {
  return buildFromDb(ERIS_OIS_TENORS.map((t) => ({ label: t, symbol: `ERIS_OIS_${t}` })));
}

// AI 巨头 + 甲骨文 + CoreWeave + SpaceX + 软银 单名 CDS:读库原始价,xform 成约定 spread(bp)。"tenor" 复用为公司名。
// 非真曲线(公司无序),但复用 CurveBody 给前端「AI CDS」tab 当时间序列看(每名一条线,见 web/pages/curveHistory)。
// 票息按名不同(CoreWeave 500bp 档),故逐名给 xform。
// 美国公司以 ICE 结算价为准,ICE 开始存数之前接 DTCC 成交回填的那段(见 jobs/dtccCdsSnapshot)。
function buildAiCds(): CurveBody {
  return buildFromDb(
    AI_CDS.map((c) => ({
      label: c.name,
      symbol: c.jpy ? `DTCC_CDS_${c.ticker}` : `ICE_CDS_${c.ticker}`,
      before: c.jpy ? undefined : `DTCC_CDS_${c.ticker}`,
      xform: (v: number) => cdsPriceToSpreadBp(v, c.coupon, c.jpy ? JPY_CDS : USD_CDS),
      // 成交价(单笔可能少报前端费)才剔;ICE 是清算所结算价,不动
      clean: c.jpy ? dropLowPrints : undefined,
    })),
  );
}

// 现拉外部源的曲线(FRED / 财政部 / MOF,冷拉 1~6s)。走 swrCache:有旧值先回、过期后台刷新,
// 结果落盘 → 服务端重启后也是先回盘上那份(见 swrCache)。
const LIVE_BUILDERS: Record<string, () => Promise<CurveBody>> = {
  treasury: () => buildUst(fetchTreasuryCurve, UST_TENORS), // 默认国债(财政部直发)
  credit_rating: () => buildFredCurve(CREDIT_RATING),
  credit_term: () => buildFredCurve(CREDIT_TERM),
  bei: buildBei, // 通胀预期(BEI = 财政部名义 − 财政部实际 现算)
  // 实际收益率曲线(TIPS,财政部直发;= FRED DFII 同值,但 DFII 经 H.15 固定晚一个工作日,故不用)。
  // 与 bei 同档位,便于 名义 / 实际 / 通胀 三条对读。
  // ⚠️ ACM / Kim-Wright 期限溢价模型只发到 10Y,30Y 段的成分拆解只能靠这条实际收益率
  //(注意方向:面板上 real 是直读,反倒是 bei 由 名义 − 实际 现算 —— 别写成「名义 − BEI」)。
  real: () => buildUst(fetchTreasuryRealCurve, UST_REAL_TENORS),
  jgb: buildJgb, // 日本国债收益曲线(MOF)
};

// 读库的曲线每次直读、不缓存:库由 daily job(别的进程)写,进程内缓存看不到,反而会把新数据挡住。
const DB_BUILDERS: Record<string, () => CurveBody> = {
  sofr_ois: buildOis,
  ai_cds: buildAiCds, // AI 巨头 + 甲骨文 + CoreWeave + SpaceX 单名 CDS(ICE 结算价读时换算 spread bp)
};

/** 本次现拉失败的期限用上一份顶上,记入 `fallback`;上一份也没有的照旧 unavailable。 */
export function fillFromPrev(body: CurveBody, prev: CurveBody | null): CurveBody {
  const fill = body.unavailable.filter((t) => prev?.series[t]?.length);
  if (!prev || !fill.length) return body;

  return {
    ...body,
    series: { ...body.series, ...Object.fromEntries(fill.map((t) => [t, prev.series[t]])) },
    unavailable: body.unavailable.filter((t) => !fill.includes(t)),
    fallback: fill,
  };
}

/**
 * 长历史版(`history=full`,只给图表编辑器用):财政部那三条从各自有数的第一年拉起
 * (名义 1990、实际 / BEI 2003)。**与默认版分开缓存、分开落盘** —— 旧页面仍是全站统一的 2018 起,
 * 它们的分位 / 时间轴不受影响。
 */
const FULL_BUILDERS: Record<string, () => Promise<CurveBody>> = {
  treasury: () => buildUst(() => fetchTreasuryCurve(undefined, undefined, UST_FIRST_YEAR), UST_TENORS),
  real: () => buildUst(() => fetchTreasuryRealCurve(undefined, undefined, UST_REAL_FIRST_YEAR), UST_REAL_TENORS),
  bei: () => buildBei(UST_REAL_FIRST_YEAR),
};

// 每个 source 一份缓存。TTL / 重试间隔与 regime 同(EOD 日频,6h 安全;降级结果 10 分钟后重试)。
function curveCaches(builders: Record<string, () => Promise<CurveBody>>, fileSuffix: string) {
  return Object.fromEntries(
    Object.entries(builders).map(([source, build]) => [source, curveCache(source, build, fileSuffix)]),
  );
}

function curveCache(source: string, build: () => Promise<CurveBody>, fileSuffix: string) {
  return createSwrCache<CurveBody>({
    ttlMs: 6 * 60 * 60 * 1000,
    retryMs: 10 * 60 * 1000,
    snapshotPath: resolve(PROJECT_ROOT, 'data', 'cache', `yield-${source}${fileSuffix}.json.gz`),
    load: async (prev) => {
      // 构造器整个抛(如 MOF CSV 挂了)= 全部期限都没拉到:按「全缺」降级,而不是让真冷请求 500。
      const tenors = prev?.tenors ?? [];
      const body = await build().catch((e: unknown) => {
        console.warn(`[yield-curve] ${source} 现拉失败,本次全部期限 unavailable: ${(e as Error).message}`);
        return { tenors, series: {}, unavailable: tenors };
      });
      return { value: fillFromPrev(body, prev), complete: body.tenors.length > 0 && !body.unavailable.length };
    },
  });
}

const liveCaches = curveCaches(LIVE_BUILDERS, '');
const fullCaches = curveCaches(FULL_BUILDERS, '-full');

export const yieldCurveRoute = new Hono().get('/', async (c) => {
  // 缺 source → 默认 treasury;给了无效 source → 400(不静默兜底成国债,否则拼错的 source 会伪装成合理数据)。
  const source = c.req.query('source') ?? 'treasury';

  // 长历史版只有财政部那三条;其它源没有更长的历史可给,照常回默认版
  if (c.req.query('history') === 'full' && Object.hasOwn(fullCaches, source)) {
    const { value, refreshing, partial } = await fullCaches[source].get();
    return c.json({ ...value, refreshing, partial });
  }
  // 只认自有属性:`source=toString` / `__proto__` 会顺着原型链命中,随后抛成 500 而不是 400。
  if (Object.hasOwn(liveCaches, source)) {
    const { value, refreshing, partial } = await liveCaches[source].get();
    return c.json({ ...value, refreshing, partial });
  }
  if (Object.hasOwn(DB_BUILDERS, source)) return c.json(DB_BUILDERS[source]());
  return c.json({ error: `unknown source: ${source}` }, 400);
});
