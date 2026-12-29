import { fetchWithTimeout } from './http';
import { fetchRateSwapDay, parseRateSwaps, type RateSwapDay, type RateSwapSpec, type RateSwapTrade } from './dtccRates';

// 美元零息通胀掉期(ZCIS,CPI-U)的成交(DTCC 公开披露,文件与筛法见 dtccRates)。
// 只取 1Y / 2Y:BEI 从 5Y 起(TIPS 短端不流动),短端市场通胀定价只有掉期给得出。
export const ZCIS_TENORS = { '1Y': 1, '2Y': 2 } as const;
export type ZcisTenor = keyof typeof ZCIS_TENORS;
export type ZcisTrade = RateSwapTrade<ZcisTenor>;
export type ZcisDay = RateSwapDay<ZcisTenor>;

// ⚠️ 老化合约(如 2026-01-01 起息、固定利率 3.5%)不剔时,2026-11-12 的 1Y 中位数 2.658%、只收即期起息的 2.113%。
// 打包成交(Package indicator)与非打包的中位数实测差 ≤ 4bp,不剔。
const SPEC: RateSwapSpec<ZcisTenor> = {
  fisn: 'NA/Swap Infl Idx USD',
  isUnderlier: (name) => name === 'USA-CPI-U',
  tenors: ZCIS_TENORS,
  maxSpotLagDays: 6,
};

export function parseDtccZcis(csv: string): ZcisDay {
  return parseRateSwaps(csv, SPEC);
}

/** 某天的披露文件;源已不保留那天(403/404)回 null,其它失败抛错。 */
export function fetchDtccZcisDay(date: string, doFetch = fetchWithTimeout): Promise<ZcisDay | null> {
  return fetchRateSwapDay(date, SPEC, doFetch);
}
