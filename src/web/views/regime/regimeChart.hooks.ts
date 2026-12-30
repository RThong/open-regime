// regime 视图的数据层:/api/regime 取数 + dim 类型。
// 固定维度的配置在 pages/<视角>/docs.ts,由 views/chartDoc/DocChart 画。
import useSWR from 'swr';
import { useServerRefresh } from '../../hooks/useServerRefresh';
import type { Bar } from '../../chart/core';
import type { ChartDoc } from '../chartDoc/chartDoc';
import type { Snapshot } from '../../../shared/calc/industryMonitor';
import { getJson, SWR_OPTS } from '../../lib/http';

export type RegimePoint = { date: string; value: number };
export type RegimeData = {
  series: Record<string, RegimePoint[]>;
  /** 产业监控 v4 的整份快照(服务端每次请求现算,见 routes/regime 的 monitorRead) */
  industryMonitor?: Snapshot;
  unavailable: string[];
  /** 本次现拉失败、服务端用上一份成功数据顶上的序列(面板标「沿用上次」)。 */
  fallback?: string[];
  /** 服务端缓存过期、后台刷新中(见 server/swrCache):先给的是旧数据。 */
  refreshing?: boolean;
  /** 服务端缓存值不完整(有源没拉到,等重试)。 */
  partial?: boolean;
  ohlc?: Record<string, Bar[]>;
};
const NO_DATA: RegimeData = { series: {}, unavailable: [] }; // 稳定空引用,避免 render 抖动
/** 三个 regime 视角共用;SWR 按 URL 去重,只发一次 /api/regime。 */
/** enabled = false 时不发请求(图表编辑器图上没用到 regime 序列时,不拉这份大响应)。 */
export function useRegimeData(enabled = true) {
  const {
    data = NO_DATA,
    error,
    isLoading,
    mutate,
  } = useSWR(enabled ? '/api/regime' : null, getJson<RegimeData>, SWR_OPTS);
  useServerRefresh('/api/regime', data, mutate);
  return { data, error: error as Error | undefined, isLoading };
}
export type RegimeDim =
  | 'credit'
  | 'creditRating'
  | 'leverage'
  | 'liquidity'
  | 'sentiment'
  | 'gamma'
  | 'macro'
  | 'ism'
  | 'labor'
  | 'gdp'
  | 'vol'
  | 'ratesVol'
  | 'inflSource'
  | 'policyRepricing'
  | 'ratesDecomp'
  | 'jpy'
  | 'jpFlows'
  | 'jgbVol'
  | 'jpBanks'
  | 'jpInflation'
  | 'jpBusiness'
  | 'jpGap'
  | 'jpTermPremium'
  | 'jpReal'
  | 'jpOis'
  | 'valuation'
  | 'forwardErp'
  | 'financialConditions'
  | 'concentration'
  | 'attackDefense'
  | 'oil'
  | 'refinery'
  | 'pump'
  | 'btc'
  | 'btcOnchain'
  // 曲线期限走势(每个期限一条线 + 差值格,见 pages/curveHistory)
  | 'ustHistory'
  | 'oisHistory'
  | 'realHistory'
  | 'beiHistory'
  | 'jgbHistory';
/** 固定维度(配置写死那些,各是一份 ChartDoc)。 */
export type FixedDim = RegimeDim;
/** 一个视角贡献的那几个 dim 的 ChartDoc(pages/<视角>/docs.ts 用 satisfies 对齐,汇总在 pages/regimeDims)。 */
export type RegimeDocs = Partial<Record<FixedDim, ChartDoc>>;
