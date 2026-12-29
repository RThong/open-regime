import { fetchWithTimeout } from './http';
import { fetchRateSwapDay, parseRateSwaps, type RateSwapDay, type RateSwapSpec } from './dtccRates';

// 日元 OIS(TONA)1Y / 10Y 的成交(DTCC 公开披露,文件与筛法见 dtccRates)。只用来补 JSCC 结算利率(jsccOis)开始存之前的历史;
// 6 个月以内每天只有 0~1 笔,补不了。
// 与 JSCC 同日对账(2026-12-29):1Y 差 0.0 / −0.1bp、10Y 差 +0.1 / −1.0bp(2024-12-30 / 2025-01-10)。
export type JpyOisTenor = '1Y' | '10Y';

const SPEC: RateSwapSpec<JpyOisTenor> = {
  fisn: 'NA/Swap OIS JPY',
  // 写法不统一:JPY-TONA-OIS Compound / JPY-TONA-OIS-COMPOUND / JPY-TONA Compounded Index
  isUnderlier: (name) => name.startsWith('JPY-TONA'),
  tenors: { '1Y': 1, '10Y': 10 },
  // T+2,但跨日本年末年始会到 8 天(2024-12-30 成交、2025-01-07 起息)
  maxSpotLagDays: 8,
  // 个别日子成批转让旧仓位、压过正常成交:2025-12-11 的 10Y 63 笔里 42 笔带前端费,不剔中位数 1.631%、剔后 1.751%
  skipUpfront: true,
};

export function parseDtccJpyOis(csv: string): RateSwapDay<JpyOisTenor> {
  return parseRateSwaps(csv, SPEC);
}

/** 某天的披露文件;源已不保留那天(403/404)回 null,其它失败抛错。 */
export function fetchDtccJpyOisDay(date: string, doFetch = fetchWithTimeout): Promise<RateSwapDay<JpyOisTenor> | null> {
  return fetchRateSwapDay(date, SPEC, doFetch);
}
