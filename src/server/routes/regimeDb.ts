import type { Database } from 'bun:sqlite';
import { adLine, preferLive, rollingMean, type Point } from '../analytics/regime';
import { OIS_INPUT_TENORS, hikesByTenor } from '../../shared/calc/policyPath';
import type { SeriesKey } from '../../shared/regimeSeries';
import { nearMinusFar } from '../analytics/termStructure';
import { getMarketSeries, getSecFundamentals } from '../storage/repository';
import { cdsPriceToSpreadBp, USD_CDS } from '../analytics/rateCurves';
import { AI_CDS } from '../../shared/rateCurveDefs';
import { calQuarter } from '../../shared/calc/calQuarter';
import {
  BUYER_FCF_SERIES,
  BUYER_FCFQ_SERIES,
  BUYER_CAPEX_OCF_SERIES,
  BUYER_CAPEX_OCFQ_SERIES,
  BUYER_SHR_RET_SERIES,
  BUYER_DEBT_FIN_SERIES,
  BUYER_SBC_SERIES,
  deriveFinancing,
  deriveSeries,
  seriesId as secSeriesId,
  trailingContiguous,
} from '../analytics/secFundamentals';
import { twseSeriesId } from '../fetchers/twseRevenue';
import {
  ACTIVE_TICKERS,
  SEC_BUYER_FCF_KEY,
  SEC_BUYER_FCFQ_KEY,
  SEC_BUYER_CAPEX_OCF_KEY,
  SEC_BUYER_CAPEX_OCFQ_KEY,
  SEC_BUYER_SHR_RET_KEY,
  SEC_BUYER_DEBT_FIN_KEY,
  SEC_BUYER_SBC_KEY,
  fundKey,
  kindsOf,
  trimsGaps,
  type FundKind,
} from '../../shared/aiChain';
import { type OhlcBar, JOB_WRITTEN_SERIES, OIS_HIKE_HORIZONS, PUT_CALL_MAS } from './regimeKeys';

// /api/regime 里读库的那部分:daily job 写进 market_series 的序列、SEC 基本面、Eris OIS 派生的加息次数。
// (QQQ / BTC 现货、BRK 链上、VIX / VXN / SKEW 2026-11-17 起改现拉,在路由文件的 fetchFresh 里。)
// 现拉外部源在路由文件的 fetchFresh 里;这里只碰本地 SQLite。

/** 库里的日 bar → 蜡烛点。OHLC 三项可空(部分源只给收盘),缺则退化成十字线(open=high=low=close)。 */
export function toOhlc(
  bars: Array<{ date: string; open: number | null; high: number | null; low: number | null; close: number }>,
): OhlcBar[] {
  return bars.map((b) => ({
    time: b.date,
    open: b.open ?? b.close,
    high: b.high ?? b.close,
    low: b.low ?? b.close,
    close: b.close,
  }));
}

/** kind → 库里 series_id。查表而非分支:漏一档是编译错误(Record 要求键齐)。 */
const SERIES_ID: Record<FundKind, (ticker: string) => string> = {
  // gm/capex/fcf/fcfq 无论来自 companyfacts 还是季报 6-K,原始行都落同一张表、派生同一套
  // `SEC_*` 序列(见 jobs/sec6kReports),所以这里不必按源分层。
  gm: (t) => secSeriesId(t, 'GM'),
  capex: (t) => secSeriesId(t, 'CAPEX'),
  fcf: (t) => secSeriesId(t, 'FCF'),
  fcfq: (t) => secSeriesId(t, 'FCFQ'),
  rev: (t) => secSeriesId(t, 'REV'),
  revGrowth: (t) => secSeriesId(t, 'REVG'),
  capexCloud: (t) => secSeriesId(t, 'CAPEXCLOUD'),
  revM: (t) => twseSeriesId(t, 'revM'),
  revYoy: (t) => twseSeriesId(t, 'revYoy'),
};

/**
 * CDX 主力 5Y:ICE 结算价(ice_cds 分组每天存)为准,ICE 开始存之前接 DTCC 成交回填的段;
 * 价按单名同一套 CDS 定价模型反解成约定利差,发 %(与 HY OAS 同单位,能叠在一格里比)。
 * ⚠️ HY 的报价惯例回收率有说 30% 的,这里统一按 40%:2026-11 实测两者只差约 3bp。
 */
export function cdxSpreadPct(db: Database, index: 'IG' | 'HY', coupon: number): Point[] {
  const ice = getMarketSeries(db, `ICE_CDX_${index}`);
  const iceFirst = ice[0]?.date ?? '9999';
  const joined = [...getMarketSeries(db, `DTCC_CDX_${index}`).filter((p) => p.date < iceFirst), ...ice];

  return joined.flatMap((p) => {
    const bp = cdsPriceToSpreadBp(p.value, coupon);
    return Number.isFinite(bp) ? [{ date: p.date, value: bp / 100 }] : [];
  });
}

/**
 * 读**全部来自本地库**的东西:market_series 的直读几条、以及由它们派生的量。
 * 主路径与缓存命中路径共用这一个函数 —— 上一版只覆盖了 market_series 的成对映射,
 * 结果 qqq / ohlc.btc / btcSharpe1y / vxTermSpread 四组照旧不重读,注释却写着"凡是 job 写的都重读"。
 * 抽成一处就不会再出现"框架比实现宽"这种事:加一条只改这里,两条路径同时生效。
 */
export function readDbBacked(
  db: Database,
  /** MOVE 现拉的那条腿。它不来自库,但 MOVE 的最终值是「它 + 库里补丁」合并出来的,所以合并动作得放在这。 */
  moveLive: Point[],
  /** FRED SOFR 定盘值:OIS 加息次数的基准(现拉),曲线那半在库里,所以同样得在这里合。 */
  sofrLive: Point[],
  /** HY OAS 现拉腿:FRED 只留 3 年,更早的在库里(daily 的 credit_spread 组镜像),同 MOVE 在这里合 */
  hyOasLive: Point[],
): {
  series: Record<string, Point[]>;
  unavailable: string[];
} {
  const series: Record<string, Point[]> = {};
  const unavailable: string[] = [];
  const put = (name: SeriesKey, value: Point[] | undefined) => {
    if (value?.length) series[name] = value;
    else unavailable.push(name);
  };

  JOB_WRITTEN_SERIES.forEach(([out, sym]) => {
    put(out, getMarketSeries(db, sym));
  });

  // 认沽认购比均线:日度噪音大(单日能从 0.59 跳到 0.89),读趋势看均线
  PUT_CALL_MAS.forEach(([out, sym, n]) => {
    put(out, rollingMean(getMarketSeries(db, sym), n));
  });

  // 期限结构价差走 nearMinusFar(近端 − 远端,正 = backwardation)。具名 near/far 是刻意的:
  // 方向写反不会报错、只会让人读反图,而位置参数的调换单测抓不住(见 analytics/termStructure)。
  // 它是**内连接**:两腿更新不同步时宁可少一根,也不拿旧的一腿配新的另一腿还标成新日期。
  put('vxTermSpread', nearMinusFar({ near: getMarketSeries(db, 'VX1'), far: getMarketSeries(db, 'VX3') }));

  // MOVE:实时拉的优先,库里的补丁只填 Yahoo 断供的那些天。
  put('move', preferLive(moveLive, getMarketSeries(db, 'MOVE')));
  put('hyOas', preferLive(hyOasLive, getMarketSeries(db, 'BAMLH0A0HYM2')));
  // ponytail: 只读库不现拉,FRED 当天新值要等 daily 的 credit_spread 组镜像进来;要更及时再照 hyOas 加现拉腿
  put('cccOas', getMarketSeries(db, 'BAMLH0A3HYC'));
  put('nyseAdLine', adLine(getMarketSeries(db, 'WSJ_NYSE_ADV'), getMarketSeries(db, 'WSJ_NYSE_DEC')));
  put('cdxIg', cdxSpreadPct(db, 'IG', 100));
  put('cdxHy', cdxSpreadPct(db, 'HY', 500));

  // OIS 隐含「到 N 为止累计计入几次加息」:逐日用当天整条曲线反推。Eris 由 daily job 写库,所以归这一批重读。
  // 基准 = 当日 SOFR 定盘值;FRED 次日早上才发,当天没有就沿用上一个(≤ 当日最近)。
  const oisPar = [...oisParByDate(db)].map(([date, par]) => ({
    date,
    par,
    base: sofrLive.findLast((p) => p.date <= date)?.value,
  }));
  OIS_HIKE_HORIZONS.forEach(([out, tenor]) => {
    put(
      out,
      oisPar.flatMap(({ date, par, base }) => {
        const v = base === undefined ? null : hikesByTenor(par, date, tenor, base);
        return v === null ? [] : [{ date, value: v }];
      }),
    );
  });

  return { series, unavailable };
}

/** 库里 Eris 各档按日拼成整条曲线(期限 → 百分点)。插入顺序跟 1D 的日期升序走。 */
function oisParByDate(db: Database): Map<string, Record<string, number>> {
  const points = OIS_INPUT_TENORS.flatMap((tenor) =>
    getMarketSeries(db, `ERIS_OIS_${tenor}`).map((p) => ({ tenor, ...p })),
  );

  // groupBy 的 Map 顺序 = 各日期首次出现的顺序(即 1D 那档的日期升序)
  const byDate = Map.groupBy(points, (p) => p.date);
  return new Map([...byDate].map(([date, ps]) => [date, Object.fromEntries(ps.map((p) => [p.tenor, p.value]))]));
}

/**
 * AI 链基本面派生量(季频/月频,由 jobs/aiChainFundamentals 每天跑着维护)。库里没有就归 unavailable,
 * 该 pane 留空 —— 这几条不像行情那样天天更新,job 没跑过是常态,不该整页失败。
 *
 * 序列按**启用名单 × 该家各个源的格子种类并集**派生(见 shared/aiChain 的 kindsOf),
 * 键由 fundKey 生成、与面板同源:加公司或加源都不用改这里。
 */
export function readSecSeries(db: Database): {
  series: Record<string, Point[]>;
  unavailable: string[];
} {
  const defs = [
    ...ACTIVE_TICKERS.flatMap((ticker) =>
      kindsOf(ticker).map((kind) => ({
        out: fundKey(ticker, kind),
        id: SERIES_ID[kind](ticker),
        // 裁不裁由「折线还是柱状」决定,和源无关(见 shared/aiChain 的 KIND_RENDER)。
        trim: trimsGaps(kind),
      })),
    ),
    { out: SEC_BUYER_FCF_KEY, id: BUYER_FCF_SERIES, trim: trimsGaps('fcf') },
    // 单季合计是柱状 → 不裁。裁了会在真缺一季时把缺口之前的历史柱全砍掉。
    { out: SEC_BUYER_FCFQ_KEY, id: BUYER_FCFQ_SERIES, trim: trimsGaps('fcfq') },
    // 两条都是连续比率、画折线 → 裁断档(同 capexCloud)
    { out: SEC_BUYER_CAPEX_OCF_KEY, id: BUYER_CAPEX_OCF_SERIES, trim: trimsGaps('capexCloud') },
    { out: SEC_BUYER_CAPEX_OCFQ_KEY, id: BUYER_CAPEX_OCFQ_SERIES, trim: trimsGaps('capexCloud') },
    // 融资三条是 TTM 折线 → 裁断档(同 FCF TTM)
    { out: SEC_BUYER_SHR_RET_KEY, id: BUYER_SHR_RET_SERIES, trim: trimsGaps('fcf') },
    { out: SEC_BUYER_DEBT_FIN_KEY, id: BUYER_DEBT_FIN_SERIES, trim: trimsGaps('fcf') },
    { out: SEC_BUYER_SBC_KEY, id: BUYER_SBC_SERIES, trim: trimsGaps('fcf') },
  ];

  const read = defs.map(({ out, id, trim }) => {
    const raw = getMarketSeries(db, id);
    return { out, rows: trim ? trailingContiguous(raw) : raw };
  });

  const series: Record<string, Point[]> = Object.fromEntries(
    read.filter(({ rows }) => rows.length).map(({ out, rows }) => [out, rows]),
  );
  const unavailable = read.filter(({ rows }) => !rows.length).map(({ out }) => out);

  // 被断档裁掉的点不再回报(前端 SEC 提示已撤,2026-12):看板图的说明里写着各格已知的裁剪
  return { series, unavailable };
}

/**
 * AI CDS 里几家美元名字的约定利差(bp),键 = `cds:<显示名>`,与「AI CDS」图同一口径(routes/yieldCurve 的 buildAiCds):
 * ICE 结算价为准,ICE 开始存之前接 DTCC 成交回填的那段。给产业监控的融资项用。
 */
export function readCdsBp(db: Database, names: readonly string[]): Record<string, Point[]> {
  return Object.fromEntries(
    AI_CDS.filter((c) => names.includes(c.name) && !c.jpy).map((c) => {
      const main = getMarketSeries(db, `ICE_CDS_${c.ticker}`);
      const first = main[0]?.date ?? '9999-12-31';
      const head = getMarketSeries(db, `DTCC_CDS_${c.ticker}`).filter((r) => r.date < first);
      const bp = [...head, ...main]
        .map((r) => ({ date: r.date, value: cdsPriceToSpreadBp(r.value, c.coupon, USD_CDS) }))
        .filter((p) => Number.isFinite(p.value));
      return [`cds:${c.name}`, bp];
    }),
  );
}

/**
 * 云收入单季同比 %(SEC 分部科目 cloudRev,逐份申报实例抽出、存在 sec_fundamentals),点落在财季期末。
 * 只做产业监控的展示项:AMZN / GOOGL 序列完整,ORCL 只有 9 季,不接。
 */
export function readCloudRevYoy(db: Database, ticker: string): Point[] {
  const rows = getSecFundamentals(db, ticker).filter((r) => r.concept === 'cloudRev');
  const byQ = new Map(rows.map((r) => [calQuarter(r.periodEnd), r.value]));
  const prevQ = (q: string) => `${Number(q.slice(0, 4)) - 1}${q.slice(4)}`;

  return rows.flatMap((r) => {
    const base = byQ.get(prevQ(calQuarter(r.periodEnd)));
    return base && base > 0 ? [{ date: r.periodEnd, value: (r.value / base - 1) * 100 }] : [];
  });
}

/**
 * 单季毛利率 %(1 − 单季营业成本 ÷ 单季营收),点落在财季期末。产业监控的上游项用:
 * 不用 fund:<ticker>:gm(那是 TTM,再取「近 4 季高点」等于平滑两层,红灯几乎亮不起来 —— 用户 2026-12-13 定改单季)。
 */
export function readQuarterGm(db: Database, ticker: string): Point[] {
  const rows = getSecFundamentals(db, ticker);
  const cogs = new Map(rows.filter((r) => r.concept === 'cogs').map((r) => [r.periodEnd, r.value]));

  return rows.flatMap((r) => {
    const c = cogs.get(r.periodEnd);
    return r.concept === 'revenue' && c !== undefined && r.value > 0
      ? [{ date: r.periodEnd, value: (1 - c / r.value) * 100 }]
      : [];
  });
}

/**
 * 产业监控的资金项:某家公司按日历季度(fiscal_q)的 TTM capex / OCF / 净债务融资(百万美元)与财季期末,
 * 同 FCF 合计线的派生口径(analytics/secFundamentals 的 deriveSeries / deriveFinancing)。
 */
export function readMonitorFunding(
  db: Database,
  ticker: string,
): { q: string; periodEnd: string; capex?: number; ocf?: number; debtFin?: number }[] {
  const rows = getSecFundamentals(db, ticker);
  const s = deriveSeries(rows);
  const f = deriveFinancing(rows);
  const byQ = (pts: { fiscalQ: string; value: number }[]) => new Map(pts.map((p) => [p.fiscalQ, p.value]));
  const [capex, ocf, debt] = [byQ(s.capexTtm), byQ(s.ocfTtm), byQ(f.debtFinancingTtm)];
  const ends = new Map([...s.capexTtm, ...s.ocfTtm].map((p) => [p.fiscalQ, p.date]));

  return [...ends.keys()].toSorted().map((q) => ({
    q,
    periodEnd: ends.get(q)!,
    capex: capex.get(q),
    ocf: ocf.get(q),
    debtFin: debt.get(q),
  }));
}
