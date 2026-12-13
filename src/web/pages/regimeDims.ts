// regime 视角的总表:各视角的 ChartDoc 汇总成 REGIME_DOCS。都由 DocChart 画。
// 放在 pages 层:视图(views/chartDoc、views/regime)只收 ChartDoc,不认识具体有哪些视角。
import type { ChartDoc } from '../views/chartDoc/chartDoc';
import type { FixedDim } from '../views/regime/regimeChart.hooks';
import { BTC_DOCS } from './btc/docs';
import { CREDIT_DOCS } from './credit/docs';
import { ATTACK_DEFENSE } from './featured/attackDefense';
import { CONCENTRATION } from './featured/concentration';
import { INFLATION_DOCS } from './inflation/docs';
import { JAPAN_DOCS } from './japan/docs';
import { LIQUIDITY_DOCS } from './liquidity/docs';
import { MACRO_DOCS } from './macro/docs';
import { OIL_DOCS } from './oil/docs';
import { RATES_DOCS } from './rates/docs';
import { SENTIMENT_DOCS } from './sentiment/docs';
import { VALUATION_DOCS } from './valuation/docs';

// 类型保证每个固定 dim 都有一份 doc;跨文件重名靠 views/regime/docs.test 查(展开时后者静默盖前者)
export const REGIME_DOCS: Record<FixedDim, ChartDoc> = {
  ...CREDIT_DOCS,
  ...LIQUIDITY_DOCS,
  ...SENTIMENT_DOCS,
  ...MACRO_DOCS,
  ...JAPAN_DOCS,
  ...RATES_DOCS,
  ...INFLATION_DOCS,
  ...OIL_DOCS,
  ...BTC_DOCS,
  ...VALUATION_DOCS,
  concentration: CONCENTRATION,
  attackDefense: ATTACK_DEFENSE,
};
