/**
 * `/api/regime` 对外序列名的**唯一真源**。前后端共用。
 *
 * 为什么要有这个文件:这些名字原先只是散在 `routes/regime.ts` 函数体里的字符串字面量
 * (一半以上是 `put('xxx', …)` 的派生名,不在任何表里),而前端引用它们的格子键是裸 `string`。
 * 两边靠约定对齐 —— **拼错不会报错,只会让那一格永远 unavailable**,得有人打开面板才看得见。
 *
 * 收成联合类型后:后端 `put()` 只收这里的名字、前端 pane key 也只收这里的名字,
 * 任何一侧拼错都是编译错误。加新序列 = 这里加一行,两端同时生效。
 *
 * ⚠️ 这里只管**名字**,不管数据从哪来、什么频率、要不要落库 —— 那些在
 * `docs/data-sources.md` 的取数总览表里。别把这个文件长成数据源注册表。
 */

/** 基本面序列是按启用名单派生的动态键(`fund:NVDA:fcf` / `fund:buyerFcf`),不进枚举。 */
export const FUND_KEY_PREFIX = 'fund:';
export type FundSeries = `${typeof FUND_KEY_PREFIX}${string}`;

export const REGIME_SERIES = [
  // ── 直接透传的 FRED / CBOE / CNN 源(regime.ts 的 `direct` 映射)
  'hyOas',
  // ICE BofA CCC 及以下 OAS:读库(credit_spread 组每天全量镜像 FRED),只给「信用 · 评级走势」的分位规则用
  'cccOas',
  // CDX 北美指数主力 5Y 的约定利差(%):ICE 结算价逐日存 + 之前的 DTCC 成交回填,读库换算(regimeDb)
  'cdxIg',
  'cdxHy',
  // FINRA 保证金统计(美股版融资余额,月频,日期 = 当月 1 日):借方余额同比 %
  'marginDebtYoy',
  // JPX 信用取引現在高(日本版融资余额,东京 + 名古屋信用买残金额,周频,日期 = 申込日周五)同比 %
  'jpMarginBuyYoy',
  'cor1m',
  // Cboe 3 个月隐含相关性(标普前 50 大成分股两两隐含相关性均值),面板上紧挨 cor1m 单独一格。
  'cor3m',
  'vixeq',
  'fng',
  'vix6m',
  'reverseRepo',
  'reserves',
  // 财政部 DTS 日度 TGA 余额(十亿美元,T+1),只单独一格;净流动性里的 TGA 仍是周三 WDTGAL
  'tgaDaily',
  // 纽约联储每月国债购买计划量(十亿美元,每期一点落在起始日、按阶梯画):储备管理购买 RMP / 再投资
  'rmpPlanned',
  'tsyReinvestPlanned',
  'repoUsage',
  // 联储 SOMA 持仓(FRED,周三时点,十亿美元):中长期国债 + MBS(不含短债)/ 国债 + MBS 合计。
  // 「流动性 · 边际」背景用:前者涨 = QE,后者降 = 缩表;RMP 只买短债,不进前者
  'fedLongHoldings',
  'fedSecurities',
  'wages',
  // 就业(「宏观 · 就业」):官方失业率 UNRATE(FRED)+ 芝加哥联储 CFLMI 三条(月频 %,日期 = 当月 1 日)
  'unrate',
  // 首次 / 持续申领失业金(FRED ICSA / CCSA,周频,千人,季调;日期 = 周截止日周六的前一天周五)
  'initialClaims',
  'continuingClaims',
  // 核心资本品(非国防剔飞机)新订单 / 出货(FRED NEWORDER / ANXAVS,月频,十亿美元,季调;日期 = 当月 1 日)
  'coreCapexOrders',
  'coreCapexShipments',
  // 电脑与电子产品新订单 / 出货(FRED A34SNO / A34SVS,Census M3,月频,十亿美元,季调;日期 = 当月 1 日)
  'electronicsOrders',
  'electronicsShipments',
  // 费城联储制造业「未来一般活动」扩散指数(FRED GAFDFSA066MSFRBPHI,月频,日期 = 当月 1 日;企业对未来 6 个月的预期,不是领先 6 个月)
  'phillyFutureActivity',
  // 美国实际 GDP 环比年化(季频 %,FRED A191RL1Q225SBEA,落季末;「宏观 · GDP」)
  'gdpReal',
  'lmiFlowUnemp',
  'lmiHiring',
  'lmiSeparations',
  'stickyCpi',
  't5yifr',
  'tp10Kw',

  // ── 库里读(daily job 写)。与 routes/regimeKeys.ts 的 JOB_WRITTEN_SERIES 对应
  'vix',
  'vxn',
  'skew',
  'gpuH100',
  'gpuH200',
  'gpuB200',
  'gpuB300',
  // ISM 制造业 / 服务业 PMI 及各自 Prices 分项(月频,PR Newswire 全文解析,daily 增量写库)。
  // 见 fetchers/ismPrn 与 jobs/ismSnapshot。
  'ismMfg',
  'ismSvc',
  'ismMfgPrices',
  'ismSvcPrices',
  // 新订单 / 就业 / 库存分项(同一篇月报「AT A GLANCE」表,扩散指数,50 = 持平)
  'ismMfgNewOrders',
  'ismMfgEmployment',
  'ismMfgInventories',
  'ismSvcNewOrders',
  'ismSvcEmployment',
  'ismSvcInventories',
  // Cboe 认沽认购比(认沽量 ÷ 认购量,Cboe 自家交易所口径):个股看散户 / 投机侧,指数看机构对冲侧,两条劈叉本身是信号。
  // 日频,daily 的 put_call 分组写库。见 fetchers/cboePutCall 与 jobs/putCallSnapshot
  'pcEquity',
  'pcIndex',
  'pcTotal',
  // SPX 30 天恒定期限 25Δ put / call IV 与 skew(%,Cboe VIX 分解工具页的接口,daily 的 spx_skew 分组写库)。
  // 见 fetchers/cboeVixDecomp 与 jobs/spxSkewSnapshot
  'spxPutIv25',
  'spxCallIv25',
  'spxSkew25',
  // 日本 10Y 实际利率(物価連動国債复利,JSDA 价格倒推)/ 同到期 10 年利付国债名义 / BEI(%,日频,daily 的 jgbi 分组写库,
  // 历史由日本相互证券 BB 回填 2024-04 起)。见 fetchers/jsdaJgbi 与 jobs/jgbiSnapshot
  'jpReal10',
  'jpNom10Jgbi',
  'jpBei10',
  // 日元 OIS(TONA)结算利率 1M / 3M / 6M / 1Y / 10Y(%,JSCC,daily 的 jscc_ois 分组写库,2026-12-29 起往后攒)。见 fetchers/jsccOis
  'jpOis1m',
  'jpOis3m',
  'jpOis6m',
  'jpOis1y',
  'jpOis10y',
  // 上面 1Y / 10Y 在 JSCC 开始存之前的历史(DTCC 成交中位数,%,2024-12 ~ 2026-12-28,不再更新)。见 jobs/dtccJpyOisBackfill
  'jpOis1yDtcc',
  'jpOis10yDtcc',

  // 美元零息通胀掉期 1Y / 2Y(DTCC 成交,daily 的 dtcc_zcis 分组写库):BEI 从 5Y 起,短端市场通胀定价只有掉期给得出
  'zcis1y',
  'zcis2y',
  // ── 库里读 + 派生(readDbBacked)
  'qqq',
  'btc',
  'btcSharpe1y',
  // Coinbase BTC-USD 日成交量(千 BTC,2015-07 起),「BTC › 市场」成交量柱。见 fetchers/coinbaseVolume
  'btcVolume',
  // BTC ±5% 已实现供应密度 7 日均线(cryptoDaily 写原始日值,BRK supply_density 序列)。见 fetchers/brkSupplyDensity。
  'btcSupplyDensity',
  // 同上的原始日值:只进悬停读数、不画线(均线慢几天,原始值先过线,但单日能跳 10pp)。
  'btcSupplyDensityRaw',
  // BTC 链上估值(BRK 现成值,读时现拉,见 server/live/market):现价 ÷ 全市场持仓成本 / ÷ 活跃投资者成本
  'btcMvrv',
  'btcAviv',
  // BTC 已实现亏损 7 日合计 ÷ 持仓成本(%,BRK 两条现成序列相除):链上真割肉的量。见 fetchers/brkSupplyDensity
  'btcRealizedLoss',
  // BTC 短期持有者 SOPR(倍,BRK 现成序列):持币 < 155 天的人当天卖出是赚是亏,> 1 赚。见 fetchers/brkSupplyDensity
  'btcSthSopr',
  // CoinMarketCap 加密恐惧贪婪指数(0~100,2023-06 起),「BTC › 市场」末格。见 fetchers/cmcFearGreed
  'cryptoFng',
  // 周末标记(0/1,日期同 BTC 日线):BTC 各格的灰色背景带
  'weekendFlag',
  // 攻防(「特色指标 › 攻防」,见 shared/indicators/attackDefense):XLP / QQQ 比值、20 日均线,
  // 慢线 ZigZag 防守 / 进攻 × 已确认 / 末段待定、快线防守 / 进攻的 0/1 背景标记
  'xlpQqq',
  'xlpQqqMa20',
  'adZigDefense',
  'adZigOffense',
  'adZigDefensePending',
  'adZigOffensePending',
  'adFastDefense',
  'adFastOffense',
  // 高切低 → 通杀 → 见底(攻防上格的阶段标注,见 shared/indicators/rotationPhase):最终阶段底色两条、当时状态细带三条(0/1)、买点确认与 A 候选箭头、分型标签
  'rpRotate',
  'rpKill',
  'rpNowRotate',
  'rpNowKill',
  'rpNowBottom',
  'rpLowACandidate',
  'rpAction',
  'rpLabel',
  // 踩踏监控(「踩踏监控」视角,见 shared/calc/stampede):阶段三 0/1(历史图红底)、断崖亮灯日、升级 0/1(阶段卡徽标)
  'stStage3',
  // 综合压力分(0–100,方案 A,见 shared/calc/stampede 的 stressScore)
  'stStress',
  'stCliff',
  'stEscalate',
  'vxTermSpread',
  'move',
  // 认沽认购比的均线(5 / 20 / 63 个交易日 ≈ 3 个月):日度噪音大,读趋势看均线
  'pcEquityMa5',
  'pcEquityMa20',
  'pcEquityMa63',
  'pcIndexMa5',
  'pcIndexMa20',
  'pcIndexMa63',
  // NYSE 涨跌线(WSJ 市场日志每天的上涨 − 下跌家数累加,daily 的 breadth 分组写库,2026-11 起)
  'nyseAdLine',

  // ── 现拉 + 派生(主 handler)
  // ACM 期限溢价(纽约联储,月频)。不在 `direct` 映射里,是主 handler 单独现拉 + catch → null,
  // 给同格的 tp10Kw 当独立对照。见 fetchers/nyfedAcm。
  'tp10Acm',
  'netLiquidity',
  'repoStress',
  // COR3M − COR1M(百分点,同日内连接,可为负):隐含相关性期限结构,< 0 = 倒挂(近端相关性被抢先定价)。
  'corTermSpread',
  'usd',
  'usdjpy',
  // USD/JPY 1 个月(21 日)已实现波动率,年化 %:日元 carry 的波动腿
  'usdjpyRv21',
  // USD/JPY 1 个月平值隐含波动率(%,DTCC 场外期权成交反推,daily 的 dtcc_fx_vol 分组写库,2024-11 起)
  'usdjpyIv1m',
  // 盛宝场外外汇期权报价页(daily 的 saxo_fx_vol 分组写库,2026-12-15 起往后攒):平值隐含波动率 1w / 1m / 6m(%)、
  // 25Δ 风险逆转 1m / 6m(波动率点,负 = 日元看涨期权更贵)。见 fetchers/saxoFxo
  'usdjpyAtm1wSaxo',
  'usdjpyAtm1mSaxo',
  'usdjpyAtm6mSaxo',
  'usdjpyRr1mSaxo',
  'usdjpyRr6mSaxo',
  'cftcJpy',
  // Squeezemetrics GEX:做市商 SPX 期权 gamma 敞口(亿美元 / SPX 每 1 点),正 = 压波动、负 = 放大波动(伽马挤压那一侧)
  'gex',
  // 指数宽度(自建公开数据集 market-breadth-data,点时成分、无幸存者偏差,读时现拉 JSON,见 fetchers/marketBreadth):
  // 50 / 200 日线上方占比(%)、52 周新高 / 新低家数、涨跌线与 McClellan(服务端由涨跌家数算)。
  // 标普 1996 起全给(长历史是这份数据的价值:2000 科网顶、2008);纳指 2024-03-18 起
  'spxPctAbove50',
  'spxPctAbove200',
  'spxNewHighs52w',
  'spxNewLows52w',
  'spxAdLine',
  'spxMcClellan',
  'ndxPctAbove50',
  'ndxPctAbove200',
  'ndxNewHighs52w',
  'ndxNewLows52w',
  'ndxAdLine',
  'ndxMcClellan',
  // 标普各行业 200 日线上方占比(Morningstar 式 11 行业,1998 起全给)
  'spxSecTech200',
  'spxSecHealth200',
  'spxSecFin200',
  'spxSecConsCyc200',
  'spxSecConsDef200',
  'spxSecInd200',
  'spxSecEnergy200',
  'spxSecMaterials200',
  'spxSecRealEstate200',
  'spxSecUtilities200',
  'spxSecComm200',
  // LME 铜 3 个月官方价(美元/吨,Westmetall 转载,读时现拉,见 fetchers/westmetall):全球铜价,替 COMEX HG=F(2025 关税溢价失真)
  'lmeCopper3m',
  // MOF 周度跨境证券流(52 周累计净买入,兆円,正 = 买超):carry 的资金流上游。
  // 对外 = 日本居民买外国证券(寿险 / 信托 / 个人投信);对内 = 非居民买日本证券
  'jpFlowOutBonds',
  'jpFlowOutEquity',
  'jpFlowInEquity',
  'jpFlowInBonds',
  'vixCotAm',
  'vixCotLm',
  'dgs10',
  'usjp2y',
  // JGB 2Y(MOF,%)。「银行」那格 10Y 主线的对照腿:读「长端动、短端不动」要两条同格。
  'jgb2y',
  'jgb10y',
  'jgbVix',
  // 日银产出缺口 / 潜在增速(季度更新,**两条时间轴不同**:缺口是日历季度,潜在增速是财年半期)。
  // 见 fetchers/bojOutputGap —— 尤其「别 join 这两条」与「末尾待发布行」两条。
  'jpOutputGap',
  'jpPotentialGrowth',
  'jpPotTfp',
  'jpPotCapital',
  'jpPotHours',
  'jpPotWorkers',
  // 日本长端分解(中島上智模型,GitHub CSV)。名字带模型名是因为**同名指标会有第二套模型** ——
  // 美债那边 KW 与 ACM 同一天能差 100bp 以上,叫成 jpTp10 就会让两套被误当同一个东西。
  // 期限溢价 / 预期短端日频,r* 季频(带 95% 区间)。见 fetchers/nakajimaJgb。
  'jpTp10Nakajima',
  'jpExpShort10Nakajima',
  'jpRstar10Nakajima',
  'jpRstar10NakajimaLo',
  'jpRstar10NakajimaHi',
  // 日本银行业利率传导(日银统计 API + MOF JGB 2Y)。见 fetchers/bojStat、analytics/jpBanks。
  // 月频的日期 = 数据所属月份的 1 日。
  // 普通存款平均**挂牌**利率(IR02 DLDR121N,月频 %,2022-04 起;当月调查、当月中旬就发)。
  'jpDepositRate',
  // 国内银行存量贷款约定平均利率(IR04 DLLR2CIDBST1,月频 %,**成交**口径,滞后约 2 个月)。
  'jpLoanRateStock',
  // 无担保隔夜拆借利率的月均(FM01 STRDCLUCON 日频 → 月均,%)。政策利率的市场实现值,比目标低约 2bp。
  'jpCallRate',
  // 存款贝塔(比值,基准月 2024-01,月频)。只供读数、不上图 —— 图上画的是下面那两条变动线。
  'jpDepositBeta',
  // 贝塔格的两条阶梯线(月频 %,基准月起累计变动):Δ存款 与 0.6 × Δ拆借。存款线在上 ⇔ 贝塔 > 60%。
  'jpDepositDelta',
  'jpCallDelta60',
  // 存量贷款 − 存款(月频 %,粗代理 / 已兑现的那部分利差)。
  'jpLoanDepositSpread',
  // 日频 %,锚在 2Y 的日期上,存款与拆借按日期前向填充。恒等式:2Y−存款 = (拆借−存款) + (2Y−拆借)。
  'jp2yMinusDeposit',
  'jpCallMinusDeposit',
  'jp2yMinusCall',
  // 日银加息决定日(静态表,见 analytics/jpBanks 的 BOJ_HIKES)。值 = 新的拆借诱导目标 %;面板只用日期画竖线。
  'bojHikeDates',
  // 日本通胀(「日本 · 通胀」那格,月频 %,日期 = 数据所属月份的 1 日)。
  // 企业物价指数(CGPI,日银 PR01 PRCG20_2200000000,2020=100)同比 —— 生产端,领先消费端。
  'jpCgpiYoy',
  // CPI 生鮮食品及びエネルギーを除く総合(新核心核心)前年同月比,e-Stat 2025 年基准。**要 ESTAT_APP_ID**。
  'jpCoreCoreCpiYoy',
  // 内閣府景気動向指数 CI(2020=100,月频,日期 = 当月 1 日):先行 / 一致。「日本 · 景气」那格
  'jpCiLeading',
  'jpCiCoincident',
  // 日银短観「企業の物価見通し」:物价全般 1 年后 / 5 年后的企业预期平均(全规模全产业,%,季频,点落季末)。
  // 日本没有可用的 BEI(见 docs/data-sources.md「查过、确认没有的」),这是最接近的通胀预期代理;是调查不是市场定价。
  'jpInflExp1y',
  'jpInflExp5y',
  // 三菱 UFJ(东证 8306,Yahoo 8306.T)蜡烛,「银行」那格的现货参照。
  'mufg',
  'cape',
  // 超额 CAPE 收益率 = 100/CAPE − 实际 10Y(TIPS,财政部),%,月频(日期同 CAPE)。ERP − g 的代理,2018 起
  'ecy',
  // 日频 CAPE(^GSPC 日收 × Shiller 当月 CAPE ÷ 当月均价,即当日实际价格 ÷ E10;1999 起)与日频 ECY(1999 起,2002 年及以前每月一点)
  'capeDaily',
  'ecyDaily',
  // 标普 500 ÷ 标普 500 等权(^GSPC / ^SPXEW,Yahoo 现拉):已实现的市值集中度,「特色指标 · 集中度」。
  'spxEqw',
  // VIXEQ / VIX(两腿都是 CBOE 现拉,同源同历):期权隐含的集中度 / 离散度,与 spxEqw 并排在「集中度」。
  'vixeqVix',
  // 等权回撤 − 加权回撤(^SPXEW / ^GSPC 各自 252 日回撤之差,百分点):宽度透支度,付鹏图以 4 为临界值。
  'eqwDdSpread',
  'rxmSpx',
  'vixSpotTerm',
  // 即期期限结构比值:VIX9D / VIX、VIX / VIX3M(>1 = 倒挂)
  'vix9dVix',
  'vixVix3m',
  'brentWti',
  'dieselCrack',
  'rbobCrack',
  'crack321',
  'rbobYoy',
  // ULSD(NYMEX HO)批发价 $/gal。裂解三条一直在拿它当输入腿,这里单独发出来是因为
  // **零售加价(泵价 − 批发)要它当减数** —— 只发零售泵价的话,泵价涨了归因不了是原油、
  // 裂解还是零售端在加价。⚠️ 单位是 $/gal 不是 $/桶(裂解那几条 ×42 换过),别混着读。
  'ulsd',

  // ── EIA 周报(周三 10:30 ET,数据截止上周五)。水位 + 季节 z 见 analytics/seasonalZ。
  'refUtil',
  'refUtilZ5y',
  'distStocksZ5y',
  'gasStocksZ5y',
  'distExportsZ5y',
  'distYield',
  'crudeRunsYoy',
  'distProdYoy',
  // 表观需求(product supplied)4 周均同比:「紧张来自需求还是供应」里需求那一半
  'distDemandYoy',
  'gasDemandYoy',
  // 零售泵价两条 + 各自的零售加价(EIA 周度零售价调查,**周一发**,与上面那批周三的不同天)。
  // 加价 = 泵价 − 同口径批发期货,$/gal。材料里「加油站并没有按同样比例降价」「下调慢于上调」
  // 说的就是这一层 —— 批发价与裂解都在批发口径,看不见它。
  // ⚠️ 加价里含联邦 + 州燃油税(柴油约 $0.55/gal、汽油约 $0.50/gal,各州不同):
  // **水位不是纯毛利,但税近乎常数,所以变动仍然是加价的变动**。
  // ⚠️ 汽油那条是判别腿:柴油加价走阔时,只有对照汽油才分得清「全行业零售在加价」还是「柴油独有」。
  'dieselRetail',
  'gasRetail',
  'dieselRetailMargin',
  'gasRetailMargin',
  // 霍尔木兹海峡每日过船数(IMF PortWatch,AIS 推算,7 日均):海峡通没通的直接读数,原油页其余格都只是价格侧的间接反映
  'hormuzTransits',
  'hormuzTankers',

  // ── 长端分解(rates-decomposition)
  'expShort10Kw',
  'rstarHlwCurrent',
  'lProxyHlwT5yifr',
  // SEP 口径的 r* = 点阵图长期水平(FEDTARMDLR,名义)− 2%(长期 PCE 目标)。日期 = SEP 发布日,季频。
  'rstarSepImplied',

  // ── 利率预期的三样参照(FRED 现拉)。派生算法见 shared/calc/policyPath。
  // SOFR 定盘值(FRED,日频 %,次日早上发)。OIS 加息次数的基准 —— 不是 Eris 的 SOFR1D(那是 T+2 起息的掉期)。
  'sofr',
  // 政策利率目标区间上 / 下限(DFEDTARU / DFEDTARL,日频 %)
  'fedTargetUpper',
  'fedTargetLower',
  // SEP 点阵图中值:⚠️ 日期 = **预测的那一年年底**(YYYY-12-31),不是发布日;FRED 只留最新一版 SEP。
  'sepMedian',
  // 点阵图长期水平(FEDTARMDLR):日期 = SEP 发布日,季频,自带历史。
  'sepMedianLr',
  // 核心 CPI / 核心 PCE 的同比与 3 个月年化(%)。⚠️ 日期 = **数据所属月份**,不是发布日。
  'coreCpiYoy',
  'coreCpi3m',
  'corePceYoy',
  'corePce3m',
  // 全口径 CPI(CPIAUCSL)同比(%),日期 = 数据所属月份。
  'cpiYoy',
  // 例行发布日(ALFRED 首发 vintage,已天然排除季调 / 年度修订那类 vintage)。
  // 日期 = 发布日;值 = 该次发布那个月的**当前修订后**同比(不是首发值)。给日线断点对齐用。
  'coreCpiRelease',
  'corePceRelease',

  // ── 库里读 + 派生:SOFR OIS 隐含的「到 N 为止累计计入几次 25bp」(次,负 = 降息)。近似值,见 shared/calc/policyPath。
  'oisHikes3m',
  'oisHikes6m',
  'oisHikes12m',
  'oisHikes2y',
  // 堪萨斯城联储政策利率偏度 KCPRS:一年期利率期权隐含的一年后短端利率分布偏度(正 = 上行风险,负 = 下行风险)
  'policyRateSkew',

  // ── 派生量的原始腿(前端用 ChartDoc 的 calc 现算差 / 比值时要它们)
  'iorb',
  'vixSpot',
  'vix3m',
  'vix9d',
  // Cboe 标普 500 离散度指数(只有收盘,源 2014 起)
  'dspx',
  'vvix',
  'rxm',
  'spx',
  'spxew',
  'wti',
  'brent',
  'rbob',

  // ── AI 链买方(MSFT GOOGL AMZN META ORCL)合计 ROIC / WACC,季频 %,读时现拉 SEC companyfacts(见 analytics/buyerRoic)
  'buyerRoic',
  'buyerRoicMarginal',
  'buyerNopatMargin',
  'buyerTurnover',
  'buyerWacc',
  // Damodaran 月度隐含股权风险溢价 %(NYU Stern xlsx,读时现拉,见 fetchers/damodaranErp)
  'erpDamodaran',
  // 标普 500 前瞻 12 个月市盈率:美联储《金融稳定报告》附表(LSEG,月末)/ 之后的 FactSet 周报 / 换源那天(值 1,画竖线)
  'spxFwdPe',
  'spxFwdPeFactset',
  'fwdPeSwitch',
  // 前瞻 ERP %:100 ÷ 前瞻市盈率 − 10Y 名义美债 / − 10Y TIPS(1999 起),见 analytics/forwardErp
  'erpFwdNominal',
  'erpFwdReal',
  // 芝加哥联储全国金融条件指数(FRED NFCI,周频,0 = 历史均值,正 = 偏紧)
  'nfci',
  // Ramp AI Index 采用率(FRED RAMPAI*,月频 %,当月有一笔 AI 付款的企业占比;日期 = 当月 1 日)
  'rampAiAdoption',
  'rampAiOpenai',
  'rampAiAnthropic',
  'rampAiXai',
  // Ramp AI Index 周度 token 支出 / 用量指数(各厂商相加)、4 周均、厂商支出份额 %;点标周五。见 fetchers/rampTokens
  'rampTokenSpend',
  'rampTokenVolume',
  'rampTokenSpend4w',
  'rampTokenVolume4w',
  'rampTokenShareAnthropic',
  'rampTokenShareOpenai',
  'rampTokenShareGoogle',
  // 产业监控 v4(shared/calc/industryMonitor):逐日综合分 0–100、满分覆盖(能算的项合计多少分)、四色标签 0/1 色带
  'imScore',
  'imCoverage',
  'imStageGreen',
  'imStageYellow',
  'imStageOrange',
  'imStageRed',
  // 资金阶段切换生效的那天(值 1,画竖线)
  'imStageSwitch',
  // 云收入单季同比 %(SEC 分部科目,只展示、不计分)
  'imCloudYoyAmzn',
  'imCloudYoyGoogl',
  // 单季毛利率 %(库里单季营收 / 成本现算;fund:*:gm 是 TTM)
  'imGmQNvda',
  'imGmQMu',

  // ── 背景标记(0 / 1,画成背景色带)
  'oilRollCrack',
  'oilRollBrentWti',
] as const;

export type RegimeSeries = (typeof REGIME_SERIES)[number];

/**
 * 收盘进 series、整根日 K 另进 /api/regime 的 ohlc 的序列(同键)。服务端按这张表发 ohlc(漏一条编译报错),
 * 前端注册表按它标「能画蜡烛」—— 两边同一份,不会一边加了另一边不知道。
 * 只放固定面板本来就画蜡烛的(DXY、三菱 UFJ):/api/regime 每个视角都要下载,别的序列的 K 线让编辑器按需走
 * /api/yahoo/history(见前端注册表的 YAHOO_BARS)。BTC / QQQ 的 K 线来自库,也不在这张表里。
 */
export const REGIME_OHLC_KEYS = ['usd', 'mufg'] as const satisfies readonly RegimeSeries[];
export type RegimeOhlcKey = (typeof REGIME_OHLC_KEYS)[number];

/** 面板 pane / 后端 put 能用的键:枚举名,或基本面那类动态键。 */
export type SeriesKey = RegimeSeries | FundSeries;

const ENUMERATED: ReadonlySet<string> = new Set(REGIME_SERIES);

/** 运行时校验(给测试与动态来源用;类型收窄不了的地方靠它)。 */
export function isSeriesKey(k: string): k is SeriesKey {
  return ENUMERATED.has(k) || k.startsWith(FUND_KEY_PREFIX);
}
