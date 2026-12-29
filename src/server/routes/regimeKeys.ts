// /api/regime 的键名清单:哪些序列由本地库提供、OHLC 的形状。纯字面量、零依赖 ——
// 缓存策略(regimePolicy)要按这些键判断,但不该为此把 sqlite / 数据库读写一起加载进来(regimeDb 只管读库)。

// 后端不 import web 的 Bar(跨边界);内联 OHLC 形状,JSON 与前端 chart 的 Bar 一致。
export type OhlcBar = { time: string; open: number; high: number; low: number; close: number };

/**
 * 由**独立 job**写库、因此缓存命中时必须重读的序列(out 键 → market_series 的 symbol)。
 * 这些不像 FRED/CBOE 那样是请求时现拉的:进程内缓存看不到 cryptoDaily 等别的进程刚写进去的行,
 * 不重读的话,job 刚跑完最长还要等 TTL(6h)才在面板上出现。读库很便宜,不值得为它整体失效缓存。
 */
export const JOB_WRITTEN_SERIES = [
  // GPU 四条(crypto 的 ornn_gpu 分组写库)与 ISM 一样:回填过就恒有,缺了说明库没回填或 job 坏了 —— 不豁免缓存。
  ['gpuH100', 'ORNN_H100'],
  ['gpuH200', 'ORNN_H200'],
  ['gpuB200', 'ORNN_B200'],
  ['gpuB300', 'ORNN_B300'],
  // ISM 十条(月频,daily 的 ism 分组写库)。
  ['ismMfg', 'ISM_MFG_PMI'],
  ['ismSvc', 'ISM_SVC_PMI'],
  ['ismMfgPrices', 'ISM_MFG_PRICES'],
  ['ismSvcPrices', 'ISM_SVC_PRICES'],
  ['ismMfgNewOrders', 'ISM_MFG_NEW_ORDERS'],
  ['ismMfgEmployment', 'ISM_MFG_EMPLOYMENT'],
  ['ismMfgInventories', 'ISM_MFG_INVENTORIES'],
  ['ismSvcNewOrders', 'ISM_SVC_NEW_ORDERS'],
  ['ismSvcEmployment', 'ISM_SVC_EMPLOYMENT'],
  ['ismSvcInventories', 'ISM_SVC_INVENTORIES'],
  // Cboe 认沽认购比(日频,daily 的 put_call 分组写库)。同 ISM,不进「缺着也缓存」的豁免
  ['pcEquity', 'CBOE_PC_EQUITY'],
  ['pcIndex', 'CBOE_PC_INDEX'],
  ['pcTotal', 'CBOE_PC_TOTAL'],
  // 美元零息通胀掉期(日频,daily 的 dtcc_zcis 分组写库)。同 ISM,不进「缺着也缓存」的豁免
  ['zcis1y', 'DTCC_ZCIS_1Y'],
  ['zcis2y', 'DTCC_ZCIS_2Y'],
  // 美元/日元 1 个月平值隐含波动率(日频,daily 的 dtcc_fx_vol 分组写库)。同 ISM,不进「缺着也缓存」的豁免
  ['usdjpyIv1m', 'DTCC_USDJPY_IV1M'],
  // 盛宝场外外汇期权报价(日频,daily 的 saxo_fx_vol 分组写库;库里还存了其它 10 个货币对和 3m / 9m / 1y,看板暂不用)
  ['usdjpyAtm1wSaxo', 'SAXO_USDJPY_ATM_1W'],
  ['usdjpyAtm1mSaxo', 'SAXO_USDJPY_ATM_1M'],
  ['usdjpyAtm6mSaxo', 'SAXO_USDJPY_ATM_6M'],
  ['usdjpyRr1mSaxo', 'SAXO_USDJPY_RR25_1M'],
  ['usdjpyRr6mSaxo', 'SAXO_USDJPY_RR25_6M'],
  // SPX 30 天恒定期限 25Δ(日频,daily 的 spx_skew 分组写库)。同 ISM,不进「缺着也缓存」的豁免
  ['spxPutIv25', 'CBOE_SPX30_PUT25'],
  ['spxCallIv25', 'CBOE_SPX30_CALL25'],
  ['spxSkew25', 'CBOE_SPX30_SKEW25'],
  // 日本 10Y 实际利率 / 同到期名义 / BEI(日频,daily 的 jgbi 分组写库,BB 回填 2024-04 起)。同 ISM,不进「缺着也缓存」的豁免
  ['jpReal10', 'JP_REAL10'],
  ['jpNom10Jgbi', 'JP_NOM10_JGBI'],
  ['jpBei10', 'JP_BEI10'],
  // 日元 OIS 结算利率(日频,daily 的 jscc_ois 分组写库,2026-12-29 起往后攒;库里存了 1D~40Y 全部 35 档)
  ['jpOis1m', 'JSCC_OIS_1M'],
  ['jpOis3m', 'JSCC_OIS_3M'],
  ['jpOis6m', 'JSCC_OIS_6M'],
  ['jpOis1y', 'JSCC_OIS_1Y'],
  ['jpOis10y', 'JSCC_OIS_10Y'],
  // JSCC 开始存之前的历史(DTCC 成交中位数,jobs/dtccJpyOisBackfill 一次性回填,止于 2026-12-28)
  ['jpOis1yDtcc', 'DTCC_JPY_OIS_1Y'],
  ['jpOis10yDtcc', 'DTCC_JPY_OIS_10Y'],
] as const;

/** 认沽认购比均线:对外名 → 哪条原始序列、几个交易日(63 ≈ 3 个月)。readDbBacked 现算 */
export const PUT_CALL_MAS = [
  ['pcEquityMa5', 'CBOE_PC_EQUITY', 5],
  ['pcEquityMa20', 'CBOE_PC_EQUITY', 20],
  ['pcEquityMa63', 'CBOE_PC_EQUITY', 63],
  ['pcIndexMa5', 'CBOE_PC_INDEX', 5],
  ['pcIndexMa20', 'CBOE_PC_INDEX', 20],
  ['pcIndexMa63', 'CBOE_PC_INDEX', 63],
] as const;

/** OIS 隐含累计加息次数:对外名 → 以哪个期限结尾的那一段远期(见 shared/calc/policyPath)。 */
export const OIS_HIKE_HORIZONS = [
  ['oisHikes3m', '3M'],
  ['oisHikes6m', '6M'],
  ['oisHikes12m', '12M'],
  ['oisHikes2y', '2Y'],
] as const;

/** 这一批的 key 全集:缓存命中时要先把旧条目按 key 剔掉,再塞新读到的。 */
export const DB_BACKED_KEYS: ReadonlySet<string> = new Set<string>([
  ...JOB_WRITTEN_SERIES.map(([out]) => out),
  'vxTermSpread',
  'move',
  'hyOas',
  'cccOas',
  'cdxIg',
  'cdxHy',
  ...OIS_HIKE_HORIZONS.map(([out]) => out),
  ...PUT_CALL_MAS.map(([out]) => out),
  'nyseAdLine',
]);
