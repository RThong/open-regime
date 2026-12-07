// 标的目录:一条 = 一个标的的全部元数据。前后端都从这里派生,消灭原来散在
// 前端 tab / IV_INDEX、server 白名单、VRP RECIPE、抓取 job 腿列表里的多份平行配置
// (改一处即全局生效)。本文件 JSON-safe:不 import 任何前端/后端代码。
//
// 边界:catalog 只声明"是什么";异构的**抓取行为**(VIX 双写、DVOL 走 deribit、
// 指数无现货)仍留在各 job/adapter,不塞进这里。
export type MarketAsset = {
  underlying: string; // 数据键 / 期权代码(SPY / .VIX / BTC / XLP)
  optionSource: 'cboe' | 'deribit' | 'none'; // none = 不抓期权链(XLP 只做价格;SMH 另有现货 + VRP)
  tab?: { id: string; label: string }; // 有 → 进「期权」视角横 tab(XLP 无)
  index?: boolean; // 指数(.VIX):无现货报价,不抓 price
  vrp?: { ivIndex: string; window: number; periodsPerYear: number }; // 有 → 做 VRP;spot 恒 = underlying
  // 有 → 期权链另抓第二档(第一个 ≥60 天的标准月度到期),只存原始链。SPY/QQQ 不抓:周度极活跃,不缺这档。
  secondExpiry?: true;
};

export const MARKET_CATALOG: MarketAsset[] = [
  {
    underlying: 'SPY',
    // 不抓链:25Δ 两格用 SPX 30 天恒定期限(Cboe VIX 分解,daily 的 spx_skew 组,2022-09 起;见 web/pages/assetDoc)。
    // 2026-11-20 换:与 moomoo 的 SPY 25Δ 重叠 105 天,skew 平均差 0.2pp、水平相关 0.91,历史多近 4 年、不随到期日跳
    optionSource: 'none',
    tab: { id: 'spy', label: 'SPY' },
    vrp: { ivIndex: 'VIX', window: 21, periodsPerYear: 252 },
  },
  {
    underlying: 'QQQ',
    optionSource: 'cboe',
    tab: { id: 'qqq', label: 'QQQ' },
    vrp: { ivIndex: 'VXN', window: 21, periodsPerYear: 252 },
  },
  // 指数,无现货 / 无 VRP。第二档按 VIX 月度(周三,与 VX 期货同日结算)。
  { underlying: '.VIX', optionSource: 'cboe', tab: { id: 'vix', label: 'VIX' }, index: true, secondExpiry: true },
  {
    // VXTLT = CBOE 按 TLT 期权编的 30 天波动率指数(2004 起)。
    underlying: 'TLT',
    optionSource: 'cboe',
    tab: { id: 'tlt', label: 'TLT' },
    vrp: { ivIndex: 'VXTLT', window: 21, periodsPerYear: 252 },
    secondExpiry: true,
  },
  {
    underlying: 'GLD',
    optionSource: 'cboe',
    tab: { id: 'gld', label: 'GLD' },
    vrp: { ivIndex: 'GVZ', window: 21, periodsPerYear: 252 },
    secondExpiry: true,
  },
  {
    underlying: 'USO',
    optionSource: 'cboe',
    tab: { id: 'uso', label: 'USO' },
    vrp: { ivIndex: 'OVX', window: 21, periodsPerYear: 252 },
    secondExpiry: true,
  },
  {
    // 刻意**不配 tab**:BTC 的格子全在「BTC」竖视角里(市场 + 链上 + 期权),不进「期权」视角的横 tab 条。
    // 分散在两处的代价是实际踩过的 —— 同一个标的两个入口,现货那格的口径/轴各改一处就漂。
    underlying: 'BTC',
    optionSource: 'deribit',
    vrp: { ivIndex: 'DVOL', window: 30, periodsPerYear: 365 },
  },
  {
    // 同 BTC 不配 tab:IBIT(BTC 现货 ETF)的格子挂在「BTC」竖视角里,见 perspectives。
    // 隐含腿用 BITVX(CBOE 按 IBIT 期权编,2025-01 起),不用 DVOL(Deribit 7×24 口径,对不上美股时段)。
    // IBIT 只在美股时段交易 → RV 年化 252,不是 BTC 的 365。
    underlying: 'IBIT',
    optionSource: 'cboe',
    vrp: { ivIndex: 'BITVX', window: 21, periodsPerYear: 252 },
    secondExpiry: true,
  },
  {
    // 半导体。**不抓期权链**(optionSource none):2026-11-14 实测 ~30 天月度 25Δ 两翼 OI 有几百到几千张,
    // 但买卖价差 37%~58%(同一时刻 QQQ 2.5%~3.6%),连平值也有 16%~21% —— 中间价离真实成交太远,
    // 25Δ skew 是报价宽窄的噪声(同当年砍 SOXX 的理由,见 docs 与记忆)。
    // 隐含腿用 VXSMH(CBOE 按 SMH 期权、VIX 同法编,多行权价加权把单合约报价噪声平均掉;2025-09-16 起)。
    underlying: 'SMH',
    optionSource: 'none',
    tab: { id: 'smh', label: 'SMH' },
    vrp: { ivIndex: 'VXSMH', window: 21, periodsPerYear: 252 },
  },
  { underlying: 'XLP', optionSource: 'none' }, // 只做价格:攻防指标的防御腿
];

/** 期权链要另抓第二档(月度)到期日的标的。 */
export function secondExpiryUnderlyings(): string[] {
  return MARKET_CATALOG.filter((a) => a.secondExpiry).map((a) => a.underlying);
}

/** 某期权源的标的清单(cboe / deribit 白名单;none = 仅价格如 XLP)。 */
export function optionUnderlyings(source: MarketAsset['optionSource']): string[] {
  return MARKET_CATALOG.filter((a) => a.optionSource === source).map((a) => a.underlying);
}

export type VrpRecipe = { iv: string; spot: string; window: number; periodsPerYear: number };

/** VRP 配方:underlying → { iv 指数, spot(=underlying), RV 窗口, 年化周期 }。 */
export function vrpRecipes(): Record<string, VrpRecipe> {
  return Object.fromEntries(
    MARKET_CATALOG.filter((a) => a.vrp).map((a) => [
      a.underlying,
      { iv: a.vrp!.ivIndex, spot: a.underlying, window: a.vrp!.window, periodsPerYear: a.vrp!.periodsPerYear },
    ]),
  );
}

/** 前端图例:underlying → IV 指数名(SPY→VIX 等)。 */
export function ivIndexByUnderlying(): Record<string, string> {
  return Object.fromEntries(MARKET_CATALOG.filter((a) => a.vrp).map((a) => [a.underlying, a.vrp!.ivIndex]));
}

/** 走 Yahoo 抓现货价的标的:非指数、非 deribit(BTC 价由 crypto job 单独抓)。 */
export function priceLegUnderlyings(): string[] {
  return MARKET_CATALOG.filter((a) => !a.index && a.optionSource !== 'deribit').map((a) => a.underlying);
}

/**
 * 从 CBOE 抓的 IV 指数腿:非 Deribit 的 VRP 标的(含不抓期权链的 SMH)的 ivIndex,
 * 排除 VIX(它另经 VX 链路双写,不走这条)和 DVOL(Deribit)。
 */
export function cboeIvLegs(): string[] {
  return MARKET_CATALOG.filter((a) => a.vrp && a.optionSource !== 'deribit' && a.vrp.ivIndex !== 'VIX').map(
    (a) => a.vrp!.ivIndex,
  );
}
