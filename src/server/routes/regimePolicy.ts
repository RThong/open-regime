import type { Point } from '../analytics/regime';
import type { SeriesKey } from '../../shared/regimeSeries';
import { FUND_KEY_PREFIX } from '../../shared/aiChain';
import { type OhlcBar, OIS_HIKE_HORIZONS, DB_BACKED_KEYS } from './regimeKeys';

// /api/regime 的缓存策略:什么情况下这一份结果算「完整」可以缓存、缺的序列拿上一份顶上、库读与现拉怎么合并。
// 与取数无关的纯判断,从路由文件拆出来,方便单测(见 regime.test.ts)。

export type RegimeBody = {
  series: Record<string, Point[]>;
  unavailable: string[];
  ohlc?: Record<string, OhlcBar[]>;
  /** 本次现拉失败、沿用上一份成功数据顶上的序列(见 fillFromPrev)。 */
  fallback?: string[];
  /** 服务端缓存已过期、正在后台刷新:前端据此过几秒再取一次。 */
  refreshing?: boolean;
  /** 当前缓存值不完整(有源没拉到):服务端要等有请求进来才重试,前端据此隔几分钟再取一次。 */
  partial?: boolean;
};

/**
 * `moveLive` 单独存:MOVE 是「现拉的 Yahoo 腿 + 库里的补丁」合并出来的,
 * 而库那半边由 daily job(别的进程)写 —— 只缓存合并结果的话,job 补上的那天最长要等满 TTL 才出现。
 * 存住 live 腿,缓存命中时就能拿它重新和库里的 merge 一次,和 readDbBacked 的动机同一个。
 */
export type RegimeCached = {
  body: RegimeBody;
  moveLive: Point[];
  sofrLive: Point[];
  /** HY OAS 现拉腿,同 moveLive(库里是 daily job 镜像的长历史,见 jobs/creditSpreadSnapshot)。加这个字段前落盘的旧快照里没有 */
  hyOasLive?: Point[];
  /** 产业监控的市场定价腿(SLV / GLD / SMH 收盘):监控本身每次请求现算(要读库),这几条现拉的随缓存存着。旧快照里没有 */
  monitorPrices?: Record<string, Point[]>;
  /** 产业监控:ticker → 期末 → 首次定期申报日(SEC submissions 现拉) */
  firstFiled?: Record<string, Record<string, string>>;
  /** 产业监控:五家 ROIC 合计行(TTM NOPAT、期末 IC,美元),来自现拉的 SEC companyfacts */
  buyerRows?: import('../analytics/buyerRoic').RoicRow[];
};

/**
 * 缓存里的外部源部分 + 本次读库结果。缓存(尤其是重启后读回的盘上快照)里那份库读序列是旧的:
 * 先整批剔掉,再塞本次读的 —— 只覆盖不剔的话,库里这次没有的 key 会拿缓存旧值冒充。
 * 按 key 集合剔除而不是按前缀:前缀耦合的话,以后往 JOB_WRITTEN_SERIES 里加一条
 * 不叫 gpu* 的(如 vix)就会漏剔,unavailable 里出现重复项。
 */
export function mergeDbRead(
  cached: RegimeBody,
  reads: { series: Record<string, Point[]>; ohlc?: Record<string, OhlcBar[]>; unavailable: string[] }[],
): Pick<RegimeBody, 'series' | 'ohlc' | 'unavailable'> {
  const isDbRead = (k: string) => k.startsWith(FUND_KEY_PREFIX) || DB_BACKED_KEYS.has(k);
  const liveOnly = <V>(rec: Record<string, V> = {}) =>
    Object.fromEntries(Object.entries(rec).filter(([k]) => !isDbRead(k)));

  return {
    series: Object.assign(liveOnly(cached.series), ...reads.map((r) => r.series)),
    ohlc: Object.assign(liveOnly(cached.ohlc), ...reads.map((r) => r.ohlc ?? {})),
    unavailable: [...cached.unavailable.filter((n) => !isDbRead(n)), ...reads.flatMap((r) => r.unavailable)],
  };
}

/**
 * SOFR live 腿(OIS 加息次数的基准)。现拉失败时拿上一份顶上,并把四条加息次数一起标 `fallback`:
 * 否则 `sofr` 线标「沿用上次」、以它为基准的加息次数却成「暂不可用」—— 同一个原因两种提示。
 */
export function resolveSofr(
  raw: Point[] | undefined,
  prev: Point[] | undefined,
): { sofrLive: Point[]; fallback: string[] } {
  if (raw?.length || !prev?.length) return { sofrLive: raw ?? [], fallback: [] };
  return { sofrLive: prev, fallback: OIS_HIKE_HORIZONS.map(([out]) => out) };
}

/**
 * 月度 CAPE 用哪个源:Shiller 主站 > multpl;都拉不到时
 *  · 上一份里有 cape:这里给 null,交给 fillFromPrev 沿用并标「沿用上次」;
 *  · 冷启动(上一份里没有 cape,没东西可沿用):用耶鲁旧址顶着 —— 它只到 2023-09,所以 stale = true,
 *    调用方要标「沿用上次」(提示不是最新)并且不长缓存,否则陈旧结果会被存 6 小时。
 * 绝不让耶鲁盖掉更新的上一份:那样图上最新点会悄悄退回三年前。
 */
export function resolveCape(
  src: { shillerdata: Point[]; multpl: Point[]; yale: Point[] },
  prevCape: Point[] | undefined,
): { points: Point[] | null; stale: boolean } {
  const fresh = [src.shillerdata, src.multpl].find((xs) => xs.length);
  if (fresh) return { points: fresh, stale: false };
  if (prevCape?.length || !src.yale.length) return { points: null, stale: false };
  return { points: src.yale, stale: true };
}

/**
 * JGB VIX 只有一个源可用(degraded,见 fetchers/jpxJgbVix)时用什么:
 *  · 有上一份结果:历史照用上一份(两源合并的完整版),上一份最后一天**之后**的新点用活着的那个源补 ——
 *    JPX 哈希链接失效这类故障修好前一直在,单纯沿用会让图永远停在出故障那天、CBOE 的新数据白白丢掉。
 *    usedPrev = true → 面板标「沿用上次」。
 *  · 冷启动没有上一份:先用单源顶着。
 * 两种都不算完整结果(调用方据 degraded 不长缓存、10 分钟后重试)。没降级就原样用。
 */
export function resolveJgbVix(
  fresh: { points: Point[]; degraded: boolean } | null,
  prev: Point[] | undefined,
): { points: Point[] | undefined; usedPrev: boolean } {
  if (!fresh?.degraded || !prev?.length) return { points: fresh?.points, usedPrev: false };

  const last = prev.at(-1)!.date;
  return { points: [...prev, ...fresh.points.filter((p) => p.date > last)], usedPrev: true };
}

/**
 * 本次现拉失败的**外部源**序列,用上一份结果顶上,记入 `fallback`(面板标「沿用上次」)。
 * 库读的(`fund:*` / DB_BACKED_KEYS)不补:它们每次请求都重读库,缺了就是真缺。
 */
export function fillFromPrev(body: RegimeBody, prev: RegimeBody | undefined): RegimeBody {
  const fillable = body.unavailable.filter(
    (n) =>
      !n.startsWith(FUND_KEY_PREFIX) &&
      !DB_BACKED_KEYS.has(n) &&
      // btc 只有蜡烛(ohlc)、没有 series
      (prev?.series[n]?.length || prev?.ohlc?.[n as keyof typeof prev.ohlc]?.length),
  );
  if (!prev || !fillable.length) return body;

  const pick = <V>(rec: Record<string, V> | undefined) =>
    Object.fromEntries(Object.entries(rec ?? {}).filter(([k]) => fillable.includes(k)));

  return {
    ...body,
    series: { ...body.series, ...pick(prev.series) },
    ohlc: { ...pick(prev.ohlc), ...body.ohlc },
    unavailable: body.unavailable.filter((n) => !fillable.includes(n)),
    fallback: fillable,
  };
}

/**
 * 这次结果算不算完整。**完整才长缓存(6h)**;降级结果只缓存 10 分钟就重试(见 swrCache)。三类例外:
 *  · `fund:` —— SEC 季频,靠独立 job 逐季攒,从没跑过 job 的库里必然缺。
 *  · EIA 那 14 条(见 `EIA_SERIES`),**且仅当没配 key 时** —— 那是配置状态,不是失败。
 *  · e-Stat 那条(新核心核心 CPI),同样**仅当没配 ESTAT_APP_ID 时**。
 *  · AI 买方 ROIC / WACC 那 5 条(见 `SEC_BUYER_SERIES`),**仅当没配 SEC_USER_AGENT 时**(读时现拉 SEC,要这个 UA)。
 *
 * ⚠️ 第二条的「仅当」是要害:配了 key 还缺 = 网络挂了或源结构变了,属 transient,
 * 就该算不完整、10 分钟后重试。一律豁免的话会把降级结果缓存 6 小时。
 * ⚠️ 反过来不豁免也不行:README 把 EIA key 写成可选项,缺 key 时这 14 条恒缺 →
 * `every` 恒 false → 永远不完整:每 10 分钟重拉一轮全套上游。
 */
export function shouldCache(
  unavailable: readonly string[],
  { hasEiaKey, hasEstatKey, hasSecUa = true }: { hasEiaKey: boolean; hasEstatKey: boolean; hasSecUa?: boolean },
): boolean {
  // e-Stat / SEC 同理:没配 key / UA 时那几条恒缺,是配置状态不是失败。
  const exempt = new Set<string>([
    ...(hasEiaKey ? [] : EIA_SERIES),
    ...(hasEstatKey ? [] : ESTAT_SERIES),
    ...(hasSecUa ? [] : SEC_BUYER_SERIES),
  ]);

  return unavailable.every((n) => n.startsWith(FUND_KEY_PREFIX) || exempt.has(n));
}

/**
 * ⚠️ **这张名单是手抄的,必须和 fetchFresh(routes/regime.ts)里实际 `put()` 的 EIA 线一致** ——
 * 现在 14 条:周报派生 10 条(开工率水位 + 4 条季节 z + 收率 + 2 条同比 + 2 条表观需求同比)+ 零售泵价 2 条 + 零售加价 2 条。
 * 将来加第 15 条却忘了同步,缺 key 时那条不在豁免里 → 缓存又会永久关不上(见 `shouldCache`)。
 * `regimeKeys.ts` 的 `DB_BACKED_KEYS` 有同构的回归测试,这里同样在 `routes/regime.test.ts` 里钉住。
 */
export const EIA_SERIES: readonly SeriesKey[] = [
  'refUtil',
  'refUtilZ5y',
  'distStocksZ5y',
  'gasStocksZ5y',
  'distExportsZ5y',
  'distYield',
  'crudeRunsYoy',
  'distProdYoy',
  'distDemandYoy',
  'gasDemandYoy',
  // 零售两条与两条加价同样只在配了 key 时才有 —— 加价虽然有一条 Yahoo 腿(ULSD/RBOB),
  // 但缺 key 时零售腿为空、整条出不来,所以照样要豁免。裸 `ulsd` 不在此列(它与 EIA 无关)。
  'dieselRetail',
  'gasRetail',
  'dieselRetailMargin',
  'gasRetailMargin',
];

/** 只在配了 e-Stat appId 时才有的序列(见 shouldCache)。 */
export const ESTAT_SERIES: readonly SeriesKey[] = ['jpCoreCoreCpiYoy'];

/** AI 买方合计 ROIC / WACC:读时现拉 SEC companyfacts,没配 SEC_USER_AGENT(公司电脑)时恒缺 */
export const SEC_BUYER_SERIES: readonly SeriesKey[] = [
  'buyerRoic',
  'buyerRoicMarginal',
  'buyerNopatMargin',
  'buyerTurnover',
  'buyerWacc',
];

/** 产业监控的三样辅助输入(随缓存存着,monitorRead 每次请求用) */
export type MonitorAux = Pick<RegimeCached, 'monitorPrices' | 'firstFiled' | 'buyerRows'>;

/**
 * 这次没拉到的辅助输入沿用上一份(fillFromPrev 只补 body.series,这三样另补),并报出沿用了哪几样 —— 调用方据此把
 * 产业监控的序列标「沿用上次」(图上与数据健康页都看得到)。各自的期限由数据本身兜住,不在这里设:
 *  · 价格腿:读数按交易日沿用最多 5 个工作日(shared/calc/industryMonitor 的 marketAt),再旧就当缺数;
 *  · 首次申报日:旧表里没有的新期末按「期末 + 45 天」(analytics/monitorInputs),即沿用到下一次申报为止;
 *  · ROIC 合计行:只覆盖到它最后那季,新申报的季度在旧表里没有 → 那季回报项缺数,同样沿用到下一次申报为止。
 */
export function carryMonitorAux(
  fresh: MonitorAux,
  prev: RegimeCached | undefined,
): { aux: MonitorAux; carried: (keyof MonitorAux)[] } {
  const keys: (keyof MonitorAux)[] = ['monitorPrices', 'firstFiled', 'buyerRows'];
  const carried = keys.filter((k) => fresh[k] === undefined && prev?.[k] !== undefined);
  const aux = Object.fromEntries(keys.map((k) => [k, fresh[k] ?? prev?.[k]])) as MonitorAux;
  return { aux, carried };
}

/** 产业监控用到的现拉序列:任一沿用上次,综合分也跟着标 */
const MONITOR_LIVE_INPUTS = ['buyerWacc', 'buyerRoic', 'buyerRoicMarginal', 'lmeCopper3m'];

/**
 * 「沿用上次」名单里出现产业监控的现拉输入(WACC / ROIC / LME 铜)→ 补上 imScore / imCoverage。
 * 价格腿、首次申报日、ROIC 合计行在 fetchFresh 里另标;这里接住 fillFromPrev 补回的铜、软标的 WACC 这类。
 */
export function withMonitorFallback(fallback: string[]): string[] {
  if (!MONITOR_LIVE_INPUTS.some((k) => fallback.includes(k))) return fallback;
  return [...fallback, ...['imScore', 'imCoverage'].filter((k) => !fallback.includes(k))];
}
