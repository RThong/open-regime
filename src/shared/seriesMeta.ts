/**
 * `/api/regime` 每条对外序列的**显示元信息**(名称、类别、频率、单位、别名)。前后端共用。
 *
 * 与 `regimeSeries.ts` 分工:那边只管名字(拼错即编译错误),这里管「怎么给人看」;
 * 数据从哪来、要不要落库仍在 `docs/data-sources.md` 的取数总览表里,不进这张表。
 *
 * 类型是 `Record<RegimeSeries, …>`:后端加一个名字却没在这里登记 = 编译错误。
 * 图表编辑器的序列名单由这张表生成(见 web/views/chartDoc/registry.ts),登记完就能搜到。
 * `freq` 以后也给按序列频率判过期(ROADMAP L0-1)用。
 */
import type { RegimeSeries } from './regimeSeries';

export type SeriesCategory =
  | '资产'
  | '波动率'
  | '利率'
  | '信用·流动性'
  | '通胀·宏观'
  | '情绪·持仓'
  | '估值·结构'
  | '能源'
  | '日本'
  | '加密'
  | 'AI 链';

/** 下拉里的分组顺序 */
export const CATEGORIES: SeriesCategory[] = [
  '资产',
  '波动率',
  '利率',
  '信用·流动性',
  '通胀·宏观',
  '情绪·持仓',
  '估值·结构',
  '能源',
  '日本',
  '加密',
  'AI 链',
];

/** 数据的发布节奏(不是点的间隔:月频序列的日期是所属月份 1 日)。「不定」= 事件日期。 */
export type SeriesFreq = '日' | '周' | '月' | '季' | '半年' | '年' | '不定';

export type SeriesMeta = {
  label: string;
  category: SeriesCategory;
  freq: SeriesFreq;
  unit?: string;
  /** 搜索用的别名 */
  aliases?: string[];
  /**
   * 日频序列带周末点(7×24 资产、按日历日前向填充的序列)。编辑器取数时只留周一~周五。
   * ⚠️ 月 / 季频别标:它们的日期是月初 / 季末,落在周末会被整月滤掉。
   */
  weekends?: true;
  /** 不能当一条线画:事件日期(值无意义)或日期不是观测日(点阵图的日期是预测年份)。 */
  chartable?: false;
  /** 事件日期(发布日、决议日):能解析(ChartDoc 里写 render: events 画竖线),但不进编辑器下拉 —— 事件不该由用户从搜索里拼。须同时 chartable: false */
  events?: true;
  /** 不进编辑器下拉(id 照常能解析):与另一条同值、只是取法不同的腿,下拉里只该有一条 */
  hidden?: true;
};

function daily(category: SeriesCategory, label: string, unit?: string, aliases?: string[]): SeriesMeta {
  return {
    label,
    category,
    freq: '日',
    ...(unit && { unit }),
    ...(aliases && { aliases }),
  };
}

// 指数宽度序列(market-breadth-data)共用的搜索别名
const BREADTH = ['breadth', '宽度', '市场宽度'];

/** 标普某行业成分股 200 日线上方占比;行业是 Morningstar 式分类(与 GICS 大体对应、不全同),英文名也进别名。 */
function sector200(cn: string, en: string): SeriesMeta {
  return daily('估值·结构', `标普 500 ${cn}股 200 日线上方占比`, '%', [
    ...BREADTH,
    '行业',
    'sector',
    en.toLowerCase(),
    '200dma',
  ]);
}

const RAMP = ['ramp', 'ai', '企业'];

function rampAdoption(who: string): SeriesMeta {
  return {
    label: `Ramp 企业 AI 采用率 ${who}`,
    category: 'AI 链',
    freq: '月',
    unit: '%',
    aliases: [...RAMP, '采用率', 'adoption'],
  };
}

function rampToken(label: string, unit?: string): SeriesMeta {
  return { label, category: 'AI 链', freq: '周', ...(unit && { unit }), aliases: [...RAMP, 'token', 'tokenomics'] };
}

// 前瞻市盈率两段共用的搜索别名
const FWD_PE = ['pe', '市盈率', '估值', 'forward pe', '前瞻'];

// 盛宝外汇期权报价序列共用的搜索别名
const SAXO_ATM = ['日元', 'yen', '波动率', '隐含', 'saxo'];
const SAXO_RR = ['日元', 'yen', 'risk reversal', '偏斜', 'saxo'];

// 日元 OIS 各期限共用的搜索别名
const JP_OIS = ['ois', 'tona', 'jscc', '加息', '隔夜指数掉期'];

export const SERIES_META: Record<RegimeSeries, SeriesMeta> = {
  // ── 资产
  qqq: daily('资产', 'QQQ 纳指 100', '$', ['纳指', 'nasdaq']),
  lmeCopper3m: daily('资产', 'LME 铜 3 个月官方价', '$/吨', ['铜', 'copper', 'lme', '伦铜']),
  // = yh:XLP ÷ yh:QQQ(DERIVED 标 calc,不进下拉)
  xlpQqq: daily('资产', 'XLP / QQQ 攻防比值', undefined, ['攻防', '必需消费', 'xlp']),
  xlpQqqMa20: daily('资产', 'XLP / QQQ 20 日均线', undefined, ['攻防']),
  adZigDefense: { ...daily('资产', '攻防慢线:防守(已确认)'), hidden: true },
  adZigOffense: { ...daily('资产', '攻防慢线:进攻(已确认)'), hidden: true },
  adZigDefensePending: { ...daily('资产', '攻防慢线:防守(末段待定)'), hidden: true },
  adZigOffensePending: { ...daily('资产', '攻防慢线:进攻(末段待定)'), hidden: true },
  adFastDefense: { ...daily('资产', '攻防快线:防守'), hidden: true },
  adFastOffense: { ...daily('资产', '攻防快线:进攻'), hidden: true },
  rpRotate: { ...daily('资产', '轮动:最终阶段 = 高切低(① → ②)'), hidden: true },
  rpKill: { ...daily('资产', '轮动:最终阶段 = 通杀(② → ③)'), hidden: true },
  rpNowRotate: { ...daily('资产', '轮动:当时状态 = 高切低'), hidden: true },
  rpNowKill: { ...daily('资产', '轮动:当时状态 = 通杀'), hidden: true },
  rpNowBottom: { ...daily('资产', '轮动:当时状态 = 见底'), hidden: true },
  rpLowACandidate: { ...daily('资产', '轮动:阶段低点 A(候选,还会挪)'), hidden: true },
  rpAction: { ...daily('资产', '轮动:买点确认(当时 A 第一次出现)'), hidden: true },
  rpLabel: { ...daily('资产', '轮动:分型标签'), hidden: true },
  stStress: daily('波动率', '踩踏监控:综合压力分', '分', ['压力', 'stress', '踩踏']),
  stStage3: { ...daily('波动率', '踩踏监控:阶段三 风暴'), hidden: true },
  stCliff: { ...daily('波动率', '踩踏监控:断崖(VIXEQ/VIX 分位高位回落,只含亮灯日)'), hidden: true },
  stEscalate: { ...daily('情绪·持仓', '踩踏监控:升级(指数 / 个股 P/C 双高)'), hidden: true },
  usd: daily('资产', '美元指数 DXY', undefined, ['dxy', '美元']),
  // 不标 weekends:以前 Yahoo 外汇日期按 UTC 取,夏令时期间周一被标成周日才像「带周末」;已按交易所时区修正(fetchers/yahoo 的 exchangeDate)
  usdjpy: daily('资产', 'USD/JPY', undefined, ['日元', 'yen']),
  usdjpyRv21: daily('资产', 'USD/JPY 1 个月已实现波动率', '%', ['日元', 'yen', '波动率', 'carry']),
  usdjpyIv1m: daily('资产', 'USD/JPY 1 个月平值隐含波动率 (DTCC 成交反推)', '%', [
    '日元',
    'yen',
    '波动率',
    '隐含',
    'carry',
  ]),
  usdjpyAtm1wSaxo: daily('资产', 'USD/JPY 1 周平值隐含波动率 (盛宝报价)', '%', SAXO_ATM),
  usdjpyAtm1mSaxo: daily('资产', 'USD/JPY 1 个月平值隐含波动率 (盛宝报价)', '%', SAXO_ATM),
  usdjpyAtm6mSaxo: daily('资产', 'USD/JPY 6 个月平值隐含波动率 (盛宝报价)', '%', SAXO_ATM),
  usdjpyRr1mSaxo: daily('资产', 'USD/JPY 1 个月 25Δ 风险逆转 (盛宝报价)', '波动率点', SAXO_RR),
  usdjpyRr6mSaxo: daily('资产', 'USD/JPY 6 个月 25Δ 风险逆转 (盛宝报价)', '波动率点', SAXO_RR),

  // ── 波动率
  vix: daily('波动率', 'VIX', undefined, ['恐慌']),
  vxn: daily('波动率', 'VXN 纳指波动率', undefined, ['纳指波动率']),
  move: daily('波动率', 'MOVE 债市波动率', undefined, ['债市波动率']),
  skew: daily('波动率', 'SKEW 标普尾部偏度', undefined, ['尾部']),
  vix6m: daily('波动率', 'VIX6M 6 个月隐含波动率'),
  vixeq: daily('波动率', 'VIXEQ 成分股波动率'),
  cor1m: daily('波动率', 'COR1M 隐含相关性', undefined, ['相关性']),
  cor3m: daily('波动率', 'COR3M 隐含相关性', undefined, ['相关性']),
  corTermSpread: daily('波动率', '隐含相关性期限结构 COR3M − COR1M', 'pp', ['相关性']),
  vxTermSpread: daily('波动率', 'VX1 − VX3 期货期限结构', undefined, ['期限结构']),
  vixSpotTerm: daily('波动率', 'VIX − VIX3M 即期期限结构', undefined, ['期限结构']),
  vix9dVix: daily('波动率', 'VIX9D / VIX 即期期限结构', undefined, ['期限结构']),
  vixVix3m: daily('波动率', 'VIX / VIX3M 即期期限结构', undefined, ['期限结构']),

  // ── 利率
  dgs10: daily('利率', '美债 10Y', '%', ['us10y', '国债']),
  usjp2y: daily('利率', '美日 2Y 利差', '%', ['利差']),
  tp10Kw: daily('利率', '10Y 期限溢价 (KW)', '%', ['term premium']),
  tp10Acm: { label: '10Y 期限溢价 (ACM)', category: '利率', freq: '月', unit: '%', aliases: ['term premium'] },
  expShort10Kw: daily('利率', '10Y 预期短端均值 (KW)', '%'),
  rstarHlwCurrent: { label: '自然利率 r* (HLW)', category: '利率', freq: '季', unit: '%', aliases: ['rstar'] },
  lProxyHlwT5yifr: { label: 'L 代理:HLW r* + 5y5y', category: '利率', freq: '季', unit: '%' },
  rstarSepImplied: {
    label: '联储口径 r*:SEP 长期利率 − 2%',
    category: '利率',
    freq: '季',
    unit: '%',
    aliases: ['rstar'],
  },
  sofr: daily('利率', 'SOFR 定盘', '%'),
  fedTargetUpper: { ...daily('利率', '联邦基金目标区间上限', '%', ['fed', '政策利率']), weekends: true },
  fedTargetLower: { ...daily('利率', '联邦基金目标区间下限', '%', ['fed', '政策利率']), weekends: true },
  sepMedian: { label: 'SEP 点阵图中值', category: '利率', freq: '年', unit: '%', chartable: false },
  sepMedianLr: {
    label: 'SEP 点阵图长期水平',
    category: '利率',
    freq: '季',
    unit: '%',
    aliases: ['点阵图', 'dot plot'],
  },
  oisHikes3m: daily('利率', 'OIS 隐含加息次数 · 3 个月', '次', ['加息', 'ois']),
  oisHikes6m: daily('利率', 'OIS 隐含加息次数 · 6 个月', '次', ['加息', 'ois']),
  oisHikes12m: daily('利率', 'OIS 隐含加息次数 · 12 个月', '次', ['加息', 'ois']),
  oisHikes2y: daily('利率', 'OIS 隐含加息次数 · 2 年', '次', ['加息', 'ois']),
  policyRateSkew: daily('利率', '政策利率偏度 KCPRS (堪萨斯城联储)', undefined, [
    'skew',
    '偏度',
    'kcprs',
    '加息',
    '降息',
  ]),

  // ── 信用·流动性
  hyOas: daily('信用·流动性', 'HY OAS 高收益信用利差', '%', ['高收益', '信用利差']),
  // 与编辑器的 credit:CCC 同值,只为挂分位规则(规则输入只认 /api/regime 的键);下拉里只留 credit:CCC
  cccOas: { ...daily('信用·流动性', 'CCC 及以下信用利差 OAS', '%'), hidden: true },
  cdxIg: daily('信用·流动性', 'CDX 北美投资级 5Y 利差', '%', ['cdx', 'cds', '投资级', 'ig']),
  cdxHy: daily('信用·流动性', 'CDX 北美高收益 5Y 利差', '%', ['cdx', 'cds', '高收益', 'hy']),
  jpMarginBuyYoy: {
    label: '日本信用买入余额同比 (JPX 信用取引現在高)',
    category: '信用·流动性',
    freq: '周',
    unit: '%',
    aliases: ['融资余额', '信用残', '信用買い残', '杠杆', '日本', 'jpx'],
  },
  marginDebtYoy: {
    label: '美股融资余额同比 (FINRA 保证金债务)',
    category: '信用·流动性',
    freq: '月',
    unit: '%',
    aliases: ['融资余额', 'margin debt', '杠杆', 'finra'],
  },
  netLiquidity: { label: '净流动性', category: '信用·流动性', freq: '周', unit: '$B', aliases: ['liquidity'] },
  reverseRepo: daily('信用·流动性', '逆回购 RRP', '$B', ['rrp']),
  reserves: { label: '准备金', category: '信用·流动性', freq: '周', unit: '$B' },
  rmpPlanned: {
    label: '储备管理购买 RMP 计划量 (纽约联储,每期)',
    category: '信用·流动性',
    freq: '月',
    unit: '$B',
    aliases: ['rmp', 'reserve management', '扩表'],
  },
  tsyReinvestPlanned: {
    label: '国债再投资计划量 (纽约联储,每期)',
    category: '信用·流动性',
    freq: '月',
    unit: '$B',
    aliases: ['reinvestment', '再投资'],
  },
  fedLongHoldings: {
    label: '联储中长期国债 + MBS 持仓 (不含短债)',
    category: '信用·流动性',
    freq: '周',
    unit: '$B',
    aliases: ['qe', 'soma', 'mbs', '扩表'],
  },
  fedSecurities: {
    label: '联储国债 + MBS 持仓合计',
    category: '信用·流动性',
    freq: '周',
    unit: '$B',
    aliases: ['qt', 'soma', '缩表'],
  },
  tgaDaily: daily('信用·流动性', 'TGA 日度余额 (财政部 DTS)', '$B', ['tga', '财政部现金', 'dts']),
  repoUsage: daily('信用·流动性', '回购用量 (隔夜正回购全口径)', '$B', ['repo', 'srf']),
  repoStress: daily('信用·流动性', '回购压力 IORB − SOFR', '%'),

  // ── 通胀·宏观
  t5yifr: daily('通胀·宏观', '5y5y 通胀远期', '%', ['通胀预期']),
  zcis1y: daily('通胀·宏观', '通胀掉期 1Y (ZCIS)', '%', ['通胀预期', 'zcis', 'inflation swap']),
  zcis2y: daily('通胀·宏观', '通胀掉期 2Y (ZCIS)', '%', ['通胀预期', 'zcis', 'inflation swap']),
  wages: { label: '薪资增速 (Atlanta Fed)', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['工资'] },
  unrate: {
    label: '美国失业率 (BLS U-3)',
    category: '通胀·宏观',
    freq: '月',
    unit: '%',
    aliases: ['失业率', 'unemployment', '就业'],
  },
  initialClaims: {
    label: '首次申领失业金',
    category: '通胀·宏观',
    freq: '周',
    unit: '千人',
    aliases: ['icsa', '初请', '就业', 'jobless claims'],
  },
  continuingClaims: {
    label: '持续申领失业金',
    category: '通胀·宏观',
    freq: '周',
    unit: '千人',
    aliases: ['ccsa', '续请', '就业'],
  },
  coreCapexOrders: {
    label: '核心资本品新订单(非国防剔飞机)',
    category: '通胀·宏观',
    freq: '月',
    unit: '十亿美元',
    aliases: ['neworder', '资本品', 'capex', '耐用品'],
  },
  coreCapexShipments: {
    label: '核心资本品出货(非国防剔飞机)',
    category: '通胀·宏观',
    freq: '月',
    unit: '十亿美元',
    aliases: ['anxavs', '资本品', 'capex', '耐用品'],
  },
  electronicsOrders: {
    label: '电脑与电子产品新订单(不含半导体)',
    category: '通胀·宏观',
    freq: '月',
    unit: '十亿美元',
    aliases: ['a34sno', '电子', 'ai', '订单'],
  },
  electronicsShipments: {
    label: '电脑与电子产品出货',
    category: '通胀·宏观',
    freq: '月',
    unit: '十亿美元',
    aliases: ['a34svs', '电子', '半导体', 'ai', '出货'],
  },
  phillyFutureActivity: {
    label: '费城联储制造业 未来一般活动(6 个月预期)',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['费城联储', 'philly fed', 'pmi', '预期'],
  },
  gdpReal: {
    label: '美国实际 GDP 环比年化 (BEA)',
    category: '通胀·宏观',
    freq: '季',
    unit: '%',
    aliases: ['gdp', '经济增长', 'growth'],
  },
  lmiFlowUnemp: {
    label: '流量一致失业率 (芝加哥联储 CFLMI)',
    category: '通胀·宏观',
    freq: '月',
    unit: '%',
    aliases: ['失业率', 'cflmi', '就业'],
  },
  lmiHiring: {
    label: '失业者流出率 (芝加哥联储 CFLMI)',
    category: '通胀·宏观',
    freq: '月',
    unit: '%',
    aliases: ['招聘', 'hiring', 'cflmi', '就业'],
  },
  lmiSeparations: {
    label: '离职率 (芝加哥联储 CFLMI)',
    category: '通胀·宏观',
    freq: '月',
    unit: '%',
    aliases: ['裁员', 'layoffs', 'cflmi', '就业'],
  },
  stickyCpi: { label: 'Sticky CPI', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['cpi', '通胀'] },
  coreCpiYoy: { label: '核心 CPI 同比', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['cpi', '通胀'] },
  cpiYoy: {
    label: 'CPI 同比(全口径)',
    category: '通胀·宏观',
    freq: '月',
    unit: '%',
    aliases: ['cpi', '通胀', 'headline'],
  },
  coreCpi3m: { label: '核心 CPI 3 个月年化', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['cpi', '通胀'] },
  corePceYoy: { label: '核心 PCE 同比', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['pce', '通胀'] },
  corePce3m: { label: '核心 PCE 3 个月年化', category: '通胀·宏观', freq: '月', unit: '%', aliases: ['pce', '通胀'] },
  coreCpiRelease: { label: '核心 CPI 发布日', category: '通胀·宏观', freq: '不定', chartable: false, events: true },
  corePceRelease: { label: '核心 PCE 发布日', category: '通胀·宏观', freq: '不定', chartable: false, events: true },
  ismMfg: { label: 'ISM 制造业 PMI', category: '通胀·宏观', freq: '月', unit: '扩散指数', aliases: ['pmi', 'ism'] },
  ismSvc: { label: 'ISM 服务业 PMI', category: '通胀·宏观', freq: '月', unit: '扩散指数', aliases: ['pmi', 'ism'] },
  ismMfgPrices: {
    label: 'ISM 制造业 Prices',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism'],
  },
  ismSvcPrices: {
    label: 'ISM 服务业 Prices',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism'],
  },
  ismMfgNewOrders: {
    label: 'ISM 制造业 新订单',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'new orders'],
  },
  ismMfgEmployment: {
    label: 'ISM 制造业 就业',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'employment'],
  },
  ismMfgInventories: {
    label: 'ISM 制造业 库存',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'inventories'],
  },
  ismSvcNewOrders: {
    label: 'ISM 服务业 新订单',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'new orders'],
  },
  ismSvcEmployment: {
    label: 'ISM 服务业 就业',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'employment'],
  },
  ismSvcInventories: {
    label: 'ISM 服务业 库存',
    category: '通胀·宏观',
    freq: '月',
    unit: '扩散指数',
    aliases: ['pmi', 'ism', 'inventories'],
  },

  // ── 情绪·持仓
  fng: daily('情绪·持仓', 'CNN Fear & Greed', undefined, ['恐慌', '贪婪']),
  rxmSpx: daily('情绪·持仓', 'RXM/SPX 风险逆转相对表现'),
  pcEquity: daily('情绪·持仓', 'Cboe 个股认沽认购比', undefined, ['put/call', 'pcr', 'cpce', '散户']),
  pcIndex: daily('情绪·持仓', 'Cboe 指数认沽认购比', undefined, ['put/call', 'pcr', 'cpci', '对冲']),
  pcTotal: daily('情绪·持仓', 'Cboe 全部认沽认购比', undefined, ['put/call', 'pcr']),
  spxPutIv25: daily('波动率', 'SPX 30 天 25Δ put IV', '%', ['spx', '25d', '25Δ', 'skew']),
  spxCallIv25: daily('波动率', 'SPX 30 天 25Δ call IV', '%', ['spx', '25d', '25Δ', 'skew']),
  spxSkew25: daily('波动率', 'SPX 30 天 25Δ skew (put − call)', 'pp', ['spx', '25d', '25Δ', 'skew']),
  pcEquityMa5: daily('情绪·持仓', 'Cboe 个股认沽认购比 5 日均线', undefined, ['put/call', 'pcr']),
  pcEquityMa20: daily('情绪·持仓', 'Cboe 个股认沽认购比 20 日均线', undefined, ['put/call', 'pcr']),
  pcEquityMa63: daily('情绪·持仓', 'Cboe 个股认沽认购比 3 个月均线', undefined, ['put/call', 'pcr']),
  pcIndexMa5: daily('情绪·持仓', 'Cboe 指数认沽认购比 5 日均线', undefined, ['put/call', 'pcr']),
  pcIndexMa20: daily('情绪·持仓', 'Cboe 指数认沽认购比 20 日均线', undefined, ['put/call', 'pcr']),
  pcIndexMa63: daily('情绪·持仓', 'Cboe 指数认沽认购比 3 个月均线', undefined, ['put/call', 'pcr']),
  nyseAdLine: daily('估值·结构', 'NYSE 涨跌线', '家', ['advance decline', 'a/d', '广度', 'breadth', 'nyad']),
  spxPctAbove50: daily('估值·结构', '标普 500 成分股 50 日线上方占比', '%', [...BREADTH, 's5fi', '50dma']),
  spxPctAbove200: daily('估值·结构', '标普 500 成分股 200 日线上方占比', '%', [...BREADTH, 's5th', '200dma']),
  spxNewHighs52w: daily('估值·结构', '标普 500 成分股 52 周新高家数', '家', [...BREADTH, 'new high', '新高']),
  spxNewLows52w: daily('估值·结构', '标普 500 成分股 52 周新低家数', '家', [...BREADTH, 'new low', '新低']),
  spxAdLine: daily('估值·结构', '标普 500 成分股涨跌线', '家', [...BREADTH, 'advance decline', 'a/d']),
  spxMcClellan: daily('估值·结构', '标普 500 McClellan 振荡(比例调整)', undefined, [...BREADTH, 'mcclellan', 'nymo']),
  ndxPctAbove50: daily('估值·结构', '纳指 100 成分股 50 日线上方占比', '%', [...BREADTH, 'ndfi', '50dma']),
  ndxPctAbove200: daily('估值·结构', '纳指 100 成分股 200 日线上方占比', '%', [...BREADTH, 'ndth', '200dma']),
  ndxNewHighs52w: daily('估值·结构', '纳指 100 成分股 52 周新高家数', '家', [...BREADTH, 'new high', '新高']),
  ndxNewLows52w: daily('估值·结构', '纳指 100 成分股 52 周新低家数', '家', [...BREADTH, 'new low', '新低']),
  ndxAdLine: daily('估值·结构', '纳指 100 成分股涨跌线', '家', [...BREADTH, 'advance decline', 'a/d']),
  ndxMcClellan: daily('估值·结构', '纳指 100 McClellan 振荡(比例调整)', undefined, [...BREADTH, 'mcclellan']),
  spxSecTech200: sector200('科技', 'Technology'),
  spxSecHealth200: sector200('医疗', 'Healthcare'),
  spxSecFin200: sector200('金融', 'Financial Services'),
  spxSecConsCyc200: sector200('可选消费', 'Consumer Cyclical'),
  spxSecConsDef200: sector200('必需消费', 'Consumer Defensive'),
  spxSecInd200: sector200('工业', 'Industrials'),
  spxSecEnergy200: sector200('能源', 'Energy'),
  spxSecMaterials200: sector200('原材料', 'Basic Materials'),
  spxSecRealEstate200: sector200('房地产', 'Real Estate'),
  spxSecUtilities200: sector200('公用事业', 'Utilities'),
  spxSecComm200: sector200('通信服务', 'Communication Services'),
  cftcJpy: { label: 'CFTC 日元净持仓', category: '情绪·持仓', freq: '周', unit: '张', aliases: ['cot', '日元'] },
  gex: daily('情绪·持仓', '做市商 Gamma 敞口 GEX (Squeezemetrics,每 SPX 点)', '亿美元', [
    'gamma',
    'gex',
    '伽马',
    '做市商',
  ]),
  jpFlowOutBonds: {
    label: '日本居民净买外国中长期债 (52 周累计)',
    category: '日本',
    freq: '周',
    unit: '兆円',
    aliases: ['mof', '对外证券投资', '日元'],
  },
  jpFlowOutEquity: {
    label: '日本居民净买外国股票 (52 周累计)',
    category: '日本',
    freq: '周',
    unit: '兆円',
    aliases: ['mof', '对外证券投资', '日元'],
  },
  jpFlowInEquity: {
    label: '外国人净买日本股票 (52 周累计)',
    category: '日本',
    freq: '周',
    unit: '兆円',
    aliases: ['mof', '对内证券投资', '日股'],
  },
  jpFlowInBonds: {
    label: '外国人净买日本中长期债 (52 周累计)',
    category: '日本',
    freq: '周',
    unit: '兆円',
    aliases: ['mof', '对内证券投资', 'jgb'],
  },
  vixCotAm: {
    label: 'CFTC VIX 净持仓 · Asset Manager',
    category: '情绪·持仓',
    freq: '周',
    unit: '% OI',
    aliases: ['cot'],
  },
  vixCotLm: {
    label: 'CFTC VIX 净持仓 · Leveraged Money',
    category: '情绪·持仓',
    freq: '周',
    unit: '% OI',
    aliases: ['cot'],
  },

  // ── 估值·结构
  cape: { label: '席勒 CAPE', category: '估值·结构', freq: '月', aliases: ['估值', '市盈率', 'pe'] },
  ecy: {
    label: '超额 CAPE 收益率 ECY(100/CAPE − 实际 10Y)',
    category: '估值·结构',
    freq: '月',
    unit: '%',
    aliases: ['ecy', '估值', '股权风险溢价', 'erp'],
  },
  capeDaily: daily('估值·结构', '席勒 CAPE(日频自算)', undefined, ['估值', '市盈率', 'pe', 'cape']),
  ecyDaily: daily('估值·结构', '超额 CAPE 收益率 ECY(日频)', '%', ['ecy', '估值', '股权风险溢价', 'erp']),
  spxEqw: daily('估值·结构', '标普 500 ÷ 等权', undefined, ['集中度']),
  vixeqVix: daily('估值·结构', 'VIXEQ / VIX 隐含集中度', undefined, ['集中度']),
  eqwDdSpread: daily('估值·结构', '等权回撤 − 加权回撤', 'pp', ['宽度']),

  // ── 能源(EIA 周报:周三发、截止上周五;零售泵价周一发)
  brentWti: daily('能源', 'Brent − WTI', '$/桶', ['原油', 'oil']),
  dieselCrack: daily('能源', '柴油裂解', '$/桶', ['crack', 'heating oil']),
  rbobCrack: daily('能源', '汽油裂解', '$/桶', ['crack']),
  crack321: daily('能源', '3-2-1 裂解', '$/桶', ['crack']),
  rbobYoy: daily('能源', 'RBOB 汽油同比', '%'),
  ulsd: daily('能源', 'ULSD 批发 (NYMEX HO)', '$/gal', ['柴油', 'heating oil']),
  refUtil: { label: '炼厂开工率', category: '能源', freq: '周', unit: '%', aliases: ['eia'] },
  refUtilZ5y: { label: '炼厂开工率 · 季节 z', category: '能源', freq: '周', unit: 'z', aliases: ['eia'] },
  distStocksZ5y: { label: '馏分油库存 · 季节 z', category: '能源', freq: '周', unit: 'z', aliases: ['eia', '柴油'] },
  gasStocksZ5y: { label: '汽油库存 · 季节 z', category: '能源', freq: '周', unit: 'z', aliases: ['eia'] },
  distExportsZ5y: { label: '馏分油出口 · 季节 z', category: '能源', freq: '周', unit: 'z', aliases: ['eia', '柴油'] },
  distYield: { label: '馏分油收率', category: '能源', freq: '周', unit: '%', aliases: ['eia', '柴油'] },
  crudeRunsYoy: { label: '炼厂加工量同比', category: '能源', freq: '周', unit: '%', aliases: ['eia'] },
  distProdYoy: { label: '馏分油产量同比', category: '能源', freq: '周', unit: '%', aliases: ['eia', '柴油'] },
  distDemandYoy: {
    label: '馏分油表观需求同比 (4 周均)',
    category: '能源',
    freq: '周',
    unit: '%',
    aliases: ['eia', '柴油', 'product supplied'],
  },
  gasDemandYoy: {
    label: '汽油表观需求同比 (4 周均)',
    category: '能源',
    freq: '周',
    unit: '%',
    aliases: ['eia', 'product supplied'],
  },
  dieselRetail: { label: '零售柴油', category: '能源', freq: '周', unit: '$/gal', aliases: ['eia', '泵价'] },
  gasRetail: { label: '零售汽油', category: '能源', freq: '周', unit: '$/gal', aliases: ['eia', '泵价'] },
  dieselRetailMargin: { label: '柴油零售加价', category: '能源', freq: '周', unit: '$/gal', aliases: ['eia'] },
  gasRetailMargin: { label: '汽油零售加价', category: '能源', freq: '周', unit: '$/gal', aliases: ['eia'] },
  // 源含周末(船天天走):与期货同格时由 weekends 标记剔掉周末点,别让周末撑开价格格子的时间轴
  hormuzTransits: {
    ...daily('能源', '霍尔木兹过船数 (7 日均)', '艘/日', ['hormuz', '海峡', 'portwatch']),
    weekends: true,
  },
  hormuzTankers: {
    ...daily('能源', '霍尔木兹油轮过船数 (7 日均)', '艘/日', ['hormuz', '海峡', 'portwatch']),
    weekends: true,
  },

  // ── 日本
  jgb2y: daily('日本', '日债 2Y', '%', ['jgb', '日本国债']),
  jgb10y: daily('日本', '日债 10Y', '%', ['jgb', '日本国债']),
  jgbVix: daily('日本', 'JGB VIX 日债波动率', undefined, ['jgb']),
  jpReal10: daily('日本', '日本 10Y 实际利率 (物価連動国債)', '%', ['jgbi', 'real', '实际利率', '物价连动']),
  jpNom10Jgbi: daily('日本', '日债 10Y 名义 (与物価連動国債同到期)', '%', ['jgb', 'jgbi', 'bei']),
  jpBei10: daily('日本', '日本 10Y BEI', '%', ['bei', 'breakeven', '通胀预期', 'jgbi']),
  jpOis1m: daily('日本', '日元 OIS 1 个月 (TONA)', '%', JP_OIS),
  jpOis3m: daily('日本', '日元 OIS 3 个月 (TONA)', '%', JP_OIS),
  jpOis6m: daily('日本', '日元 OIS 6 个月 (TONA)', '%', JP_OIS),
  jpOis1y: daily('日本', '日元 OIS 1 年 (TONA)', '%', JP_OIS),
  jpOis10y: daily('日本', '日元 OIS 10 年 (TONA)', '%', JP_OIS),
  jpOis1yDtcc: daily('日本', '日元 OIS 1 年 · 历史 (DTCC 成交,止于 2026-12-28)', '%', JP_OIS),
  jpOis10yDtcc: daily('日本', '日元 OIS 10 年 · 历史 (DTCC 成交,止于 2026-12-28)', '%', JP_OIS),
  mufg: daily('日本', '8306.T 三菱 UFJ', '¥', ['银行', 'mufg']),
  jpTp10Nakajima: daily('日本', 'JGB 10Y 期限溢价 (中島)', '%', ['term premium']),
  jpExpShort10Nakajima: daily('日本', 'JGB 10Y 预期短端均值 (中島)', '%'),
  jpRstar10Nakajima: { label: '日本 r* 10Y (中島)', category: '日本', freq: '季', unit: '%', aliases: ['rstar'] },
  jpRstar10NakajimaLo: {
    label: '日本 r* 95% 下限 (中島)',
    category: '日本',
    freq: '季',
    unit: '%',
    aliases: ['rstar'],
  },
  jpRstar10NakajimaHi: {
    label: '日本 r* 95% 上限 (中島)',
    category: '日本',
    freq: '季',
    unit: '%',
    aliases: ['rstar'],
  },
  jpOutputGap: { label: '日本产出缺口 (需給ギャップ)', category: '日本', freq: '季', unit: '%' },
  jpPotentialGrowth: { label: '日本潜在增速', category: '日本', freq: '半年', unit: '%' },
  jpPotTfp: { label: '日本潜在增速贡献 · TFP', category: '日本', freq: '半年', unit: '%' },
  jpPotCapital: { label: '日本潜在增速贡献 · 资本', category: '日本', freq: '半年', unit: '%' },
  jpPotHours: { label: '日本潜在增速贡献 · 劳动时间', category: '日本', freq: '半年', unit: '%' },
  jpPotWorkers: { label: '日本潜在增速贡献 · 就业者', category: '日本', freq: '半年', unit: '%' },
  jpDepositRate: { label: '日本普通存款挂牌利率', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jpLoanRateStock: { label: '日本存量贷款平均利率', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jpCallRate: { label: '日本无担保隔夜拆借 (月均)', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jpDepositBeta: { label: '日本存款贝塔', category: '日本', freq: '月', aliases: ['银行'] },
  jpDepositDelta: { label: 'Δ 存款挂牌利率 (2024-01 起)', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jpCallDelta60: { label: '0.6 × Δ 拆借月均 (2024-01 起)', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jpLoanDepositSpread: { label: '日本存量贷款 − 存款', category: '日本', freq: '月', unit: '%', aliases: ['银行'] },
  jp2yMinusDeposit: daily('日本', 'JGB 2Y − 存款挂牌利率', '%', ['银行']),
  jpCallMinusDeposit: daily('日本', '拆借 − 存款', '%', ['银行']),
  jp2yMinusCall: daily('日本', 'JGB 2Y − 拆借', '%', ['银行']),
  bojHikeDates: { label: '日银加息决定日', category: '日本', freq: '不定', chartable: false, events: true },
  jpCgpiYoy: { label: '日本企业物价 CGPI 同比', category: '日本', freq: '月', unit: '%', aliases: ['通胀'] },
  jpCoreCoreCpiYoy: {
    label: '日本新核心核心 CPI 同比',
    category: '日本',
    freq: '月',
    unit: '%',
    aliases: ['通胀', 'cpi'],
  },
  jpCiLeading: {
    label: '日本景气先行指数 CI (内閣府)',
    category: '日本',
    freq: '月',
    unit: '2020=100',
    aliases: ['景气', '景気動向指数', '先行', 'ci'],
  },
  jpCiCoincident: {
    label: '日本景气一致指数 CI (内閣府)',
    category: '日本',
    freq: '月',
    unit: '2020=100',
    aliases: ['景气', '景気動向指数', '一致', 'ci'],
  },
  jpInflExp1y: {
    label: '日本企业通胀预期 1 年后 (短観)',
    category: '日本',
    freq: '季',
    unit: '%',
    aliases: ['通胀预期', 'tankan'],
  },
  jpInflExp5y: {
    label: '日本企业通胀预期 5 年后 (短観)',
    category: '日本',
    freq: '季',
    unit: '%',
    aliases: ['通胀预期', 'tankan'],
  },

  // ── 加密
  // 编辑器里用 ohlc.btc 的收盘(registry 手写那条),这里登记供其它消费方用
  btc: { ...daily('加密', 'BTC', '$', ['比特币', 'bitcoin']), weekends: true },
  btcSharpe1y: { ...daily('加密', 'BTC 1Y 滚动夏普', undefined, ['比特币', 'bitcoin']), weekends: true },
  btcVolume: {
    ...daily('加密', 'BTC 现货日成交量 (Coinbase BTC-USD)', '千 BTC', [
      '比特币',
      'bitcoin',
      '成交量',
      'volume',
      '成交额',
    ]),
    weekends: true,
  },
  btcSupplyDensity: { ...daily('加密', 'BTC 供应密度 (7 日均线)', '%', ['比特币', 'bitcoin', 'urpd']), weekends: true },
  btcSupplyDensityRaw: {
    ...daily('加密', 'BTC 供应密度 (原始日值)', '%', ['比特币', 'bitcoin', 'urpd']),
    weekends: true,
  },
  btcMvrv: {
    ...daily('加密', 'BTC MVRV (现价 ÷ 全市场持仓成本)', '倍', ['比特币', 'bitcoin', 'mvrv', '链上', '估值']),
    weekends: true,
  },
  btcSthSopr: {
    ...daily('加密', 'BTC 短期持有者 SOPR (卖价 ÷ 买价)', '倍', [
      '比特币',
      'bitcoin',
      'sopr',
      'sth',
      '短期持有者',
      '链上',
    ]),
    weekends: true,
  },
  btcRealizedLoss: {
    ...daily('加密', 'BTC 已实现亏损 (7 日合计 ÷ 持仓成本)', '%', [
      '比特币',
      'bitcoin',
      'realized loss',
      '已实现亏损',
      '投降',
      '链上',
    ]),
    weekends: true,
  },
  btcAviv: {
    ...daily('加密', 'BTC AVIV (现价 ÷ 活跃投资者成本)', '倍', [
      '比特币',
      'bitcoin',
      'aviv',
      'true market mean',
      '链上',
      '估值',
    ]),
    weekends: true,
  },
  cryptoFng: {
    ...daily('加密', '加密恐惧贪婪指数 (CoinMarketCap)', undefined, [
      'fear',
      'greed',
      '恐惧',
      '贪婪',
      '情绪',
      '比特币',
    ]),
    weekends: true,
  },
  weekendFlag: { ...daily('加密', '周末(周六 / 周日 = 1)'), weekends: true, hidden: true },

  // ── AI 链(Ornn GPU 租赁成交价,每天美东 0 点结算)
  gpuH100: { ...daily('AI 链', 'GPU 租赁价 H100', '$/GPU·时', ['gpu', '算力']), weekends: true },
  gpuH200: { ...daily('AI 链', 'GPU 租赁价 H200', '$/GPU·时', ['gpu', '算力']), weekends: true },
  gpuB200: { ...daily('AI 链', 'GPU 租赁价 B200', '$/GPU·时', ['gpu', '算力']), weekends: true },
  gpuB300: { ...daily('AI 链', 'GPU 租赁价 B300', '$/GPU·时', ['gpu', '算力']), weekends: true },
  // ── AI 链买方五家合计(季频,日历季末一点;财报季末后 3~6 周才发)
  buyerRoic: {
    label: 'AI 买方合计 ROIC (TTM)',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['roic', '资本回报'],
  },
  buyerRoicMarginal: {
    label: 'AI 买方合计 边际 ROIC(同比增量)',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['roic', '边际', 'marginal'],
  },
  buyerNopatMargin: {
    label: 'AI 买方合计 税后经营利润率 (TTM)',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['nopat', '利润率', 'roic'],
  },
  buyerTurnover: {
    label: 'AI 买方合计 资本周转率 (TTM 营收 ÷ 投入资本)',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['周转率', 'turnover', 'roic'],
  },
  buyerWacc: { label: 'AI 买方合计 WACC', category: 'AI 链', freq: '季', unit: '%', aliases: ['wacc', '资本成本'] },
  imScore: daily('AI 链', '产业监控:综合分', '分', ['产业监控', 'ai', '综合分']),
  imCoverage: { ...daily('AI 链', '产业监控:能算的项合计满分', '分'), hidden: true },
  imStageGreen: { ...daily('AI 链', '产业监控:绿(自筹期、capex ÷ OCF < 90%)'), hidden: true },
  imStageYellow: { ...daily('AI 链', '产业监控:黄'), hidden: true },
  imStageOrange: { ...daily('AI 链', '产业监控:橙(融资压力期、边际 ROIC < WACC + 1pp)'), hidden: true },
  imStageRed: { ...daily('AI 链', '产业监控:红(整体 ROIC < WACC)'), hidden: true },
  imStageSwitch: { ...daily('AI 链', '产业监控:资金阶段切换'), hidden: true },
  imCloudYoyAmzn: {
    label: 'AWS 云收入单季同比',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['aws', '云收入', 'cloud'],
  },
  imCloudYoyGoogl: {
    label: 'Google Cloud 云收入单季同比',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['google cloud', '云收入', 'cloud'],
  },
  imGmQNvda: {
    label: 'NVDA 单季毛利率',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['nvda', '毛利率', 'gross margin'],
  },
  imGmQMu: {
    label: 'MU 单季毛利率',
    category: 'AI 链',
    freq: '季',
    unit: '%',
    aliases: ['mu', '美光', '毛利率', 'gross margin'],
  },
  // ── Ramp AI Index:采用率走 FRED(全部客户的付款流水),token 走 Ramp 官网(只含接了 token 管理产品的企业)
  rampAiAdoption: rampAdoption('总体'),
  rampAiOpenai: rampAdoption('OpenAI'),
  rampAiAnthropic: rampAdoption('Anthropic'),
  rampAiXai: rampAdoption('xAI'),
  rampTokenSpend: rampToken('Ramp 企业 token 支出指数(周)'),
  rampTokenVolume: rampToken('Ramp 企业 token 用量指数(周)'),
  rampTokenSpend4w: rampToken('Ramp 企业 token 支出指数 4 周均'),
  rampTokenVolume4w: rampToken('Ramp 企业 token 用量指数 4 周均'),
  rampTokenShareAnthropic: rampToken('Ramp token 支出份额 Anthropic', '%'),
  rampTokenShareOpenai: rampToken('Ramp token 支出份额 OpenAI', '%'),
  rampTokenShareGoogle: rampToken('Ramp token 支出份额 Google', '%'),
  erpDamodaran: {
    label: '美股隐含股权风险溢价 ERP (Damodaran)',
    category: '估值·结构',
    freq: '月',
    unit: '%',
    aliases: ['erp', '风险溢价', 'damodaran', 'equity risk premium'],
  },
  spxFwdPe: {
    label: '标普 500 前瞻市盈率 (LSEG,美联储附表)',
    category: '估值·结构',
    freq: '月',
    unit: '倍',
    aliases: FWD_PE,
  },
  spxFwdPeFactset: {
    label: '标普 500 前瞻市盈率 (FactSet 周报)',
    category: '估值·结构',
    freq: '周',
    unit: '倍',
    aliases: [...FWD_PE, 'factset'],
  },
  fwdPeSwitch: {
    label: '前瞻市盈率换源日(LSEG → FactSet)',
    category: '估值·结构',
    freq: '不定',
    chartable: false,
    events: true,
  },
  erpFwdNominal: {
    label: '前瞻 ERP(盈利收益率 − 10Y 名义美债)',
    category: '估值·结构',
    freq: '周',
    unit: '%',
    aliases: ['erp', '风险溢价', '美联储模型', 'fed model', 'equity risk premium'],
  },
  erpFwdReal: {
    label: '前瞻 ERP(盈利收益率 − 10Y TIPS)',
    category: '估值·结构',
    freq: '周',
    unit: '%',
    aliases: ['erp', '风险溢价', '实际利率', 'tips', 'equity risk premium'],
  },
  nfci: {
    label: '芝加哥联储金融条件指数 NFCI',
    category: '信用·流动性',
    freq: '周',
    aliases: ['nfci', 'fci', '金融条件', 'financial conditions'],
  },

  // ── 派生量的原始腿(前端 calc 现算差 / 比值用;以前只在服务端内部用)
  iorb: { ...daily('利率', 'IORB 准备金利率', '%', ['联储', 'fed']), weekends: true },
  vix3m: daily('波动率', 'VIX3M 3 个月隐含波动率'),
  vix9d: daily('波动率', 'VIX9D 9 天隐含波动率'),
  dspx: daily('波动率', 'DSPX 标普 500 离散度', undefined, ['离散度', 'dispersion']),
  vvix: daily('波动率', 'VVIX (VIX 的波动率)'),
  // 与 vix 同值(都是 CBOE 收盘),但现拉、当天就有;给与现拉腿内连接的计算格用,下拉里只留 vix
  vixSpot: { ...daily('波动率', 'VIX(CBOE 现拉)'), hidden: true },
  rxm: daily('情绪·持仓', 'RXM 风险逆转指数', undefined, ['风险逆转']),
  spx: daily('资产', '标普 500', undefined, ['spx', 's&p', 'gspc']),
  spxew: daily('资产', '标普 500 等权', undefined, ['等权', 'rsp']),
  wti: daily('能源', 'WTI 原油期货', '$/桶', ['原油', 'oil', 'cl']),
  brent: daily('能源', 'Brent 原油期货', '$/桶', ['原油', 'oil', 'bz']),
  rbob: daily('能源', 'RBOB 汽油期货', '$/gal', ['汽油']),
  // 期货连续合约换月错配(见 shared/calc/oilRoll):1 = 这天两腿合约月份对不上,差出来的是近两月价差。
  // 0 / 1 标记,只配裂解 / Brent−WTI 那几格当背景色带(ChartDoc 写 render: background),单独加没意义 → 不进下拉
  oilRollCrack: { ...daily('能源', '裂解错月日(产品腿与 WTI 合约月不同)'), hidden: true },
  oilRollBrentWti: { ...daily('能源', 'Brent−WTI 错月日(两腿合约月不同)'), hidden: true },
};

/**
 * 服务端算出来的派生量(不是数据源直接给的数),值 = 能不能用 ChartDoc 的 calc 现算:
 *  · 'calc'   = 就是两条原始序列的差 / 比值 → 不进编辑器下拉(要看就在编辑器里用 calc 拼),固定面板也改成 calc 现算
 *  · 'server' = calc 表达不了(多项相加、乘常数、同比、z、均线、锚在第三条序列日期上…)→ 暂留下拉、名称标「派生」
 * 两种都照常由 /api/regime 发出:知识库的 skill 还在读接口,也留着给前端现算结果对账。
 */
export const DERIVED: Partial<Record<RegimeSeries, 'calc' | 'server'>> = {
  cdxIg: 'server', // 结算价 / 成交价按 CDS 定价模型反解成利差
  cdxHy: 'server',
  // ── calc:A − B / A ÷ B
  jpBei10: 'calc', // jpNom10Jgbi − jpReal10
  vixeqVix: 'calc', // vixeq ÷ vixSpot(现拉 VIX,不等 daily job)
  corTermSpread: 'calc', // cor3m − cor1m
  vxTermSpread: 'calc', // VX1 − VX3(注册表的 db:VX1 / db:VX3)
  vixSpotTerm: 'calc', // vixSpot − vix3m
  vix9dVix: 'calc', // vix9d ÷ vixSpot
  vixVix3m: 'calc', // vixSpot ÷ vix3m
  rxmSpx: 'calc', // rxm ÷ spx
  // XLP ÷ QQQ。例外:攻防那格仍读这条、没改成 calc 现算 —— 线和 ZigZag 标记要出自同一份服务端快照(过渡方案,见 ROADMAP 类 Pine)
  xlpQqq: 'calc',
  xlpQqqMa20: 'server', // XLP ÷ QQQ 的 20 日均线
  repoStress: 'calc', // iorb − sofr
  spxEqw: 'calc', // spx ÷ spxew
  brentWti: 'calc', // brent − wti
  dieselRetailMargin: 'calc', // dieselRetail − ulsd(锚在周一零售)
  gasRetailMargin: 'calc', // gasRetail − rbob
  usjp2y: 'calc', // 美债 2Y − 日债 2Y(注册表的曲线腿;两国假日错开时沿用旧值,calc 带 fill)
  // ── server:calc 表达不了
  erpFwdNominal: 'server', // 100 ÷ 市盈率 − 利率,calc 没有取倒数
  erpFwdReal: 'server',
  netLiquidity: 'server', // WALCL − TGA − RRP,只取周三
  // 认沽认购比均线(编辑器的指标只有 EMA;以后有变换图层的简单均线再改 calc)
  pcEquityMa5: 'server',
  pcEquityMa20: 'server',
  pcEquityMa63: 'server',
  pcIndexMa5: 'server',
  pcIndexMa20: 'server',
  pcIndexMa63: 'server',
  nyseAdLine: 'server', // WSJ 每天上涨 − 下跌家数的累加
  spxAdLine: 'server', // market-breadth-data 每天上涨 − 下跌家数从 1996 起累加
  ndxAdLine: 'server',
  spxMcClellan: 'server', // (上涨 − 下跌) / (上涨 + 下跌) × 1000 的 19 日 − 39 日 EMA
  ndxMcClellan: 'server',
  reserves: 'server', // 源是百万美元,÷1000 换成十亿美元(乘常数)
  fedLongHoldings: 'server', // TREAST − WSHOBL + WSHOMCB,百万 → 十亿
  fedSecurities: 'server', // TREAST + WSHOMCB,百万 → 十亿
  tgaDaily: 'server', // 同上(财政部 DTS,百万 → 十亿)
  initialClaims: 'server', // 人 → 千人,周六改标周五
  continuingClaims: 'server',
  coreCapexOrders: 'server', // 百万 → 十亿美元
  coreCapexShipments: 'server',
  electronicsOrders: 'server', // 百万 → 十亿美元
  electronicsShipments: 'server',
  dieselCrack: 'server', // ULSD × 42 − WTI
  rbobCrack: 'server', // RBOB × 42 − WTI
  crack321: 'server', // (2 × RBOB + ULSD) × 42 / 3 − WTI
  distYield: 'server', // 馏分油产量 ÷ 加工量 × 100
  crudeRunsYoy: 'server', // 同比
  distProdYoy: 'server',
  distDemandYoy: 'server', // 4 周滚动均值后取同比
  gasDemandYoy: 'server',
  hormuzTransits: 'server', // 7 日滚动均值
  hormuzTankers: 'server',
  rbobYoy: 'server',
  coreCpiYoy: 'server', // 由 CPI 指数算同比 / 3 个月年化
  cpiYoy: 'server',
  coreCpi3m: 'server',
  corePceYoy: 'server',
  corePce3m: 'server',
  jpCgpiYoy: 'server',
  refUtilZ5y: 'server', // 季节 z
  distStocksZ5y: 'server',
  gasStocksZ5y: 'server',
  distExportsZ5y: 'server',
  eqwDdSpread: 'server', // 两条各算 252 日回撤再相减
  ecy: 'server', // 100 / CAPE − 同月实际 10Y 日均
  capeDaily: 'server', // ^GSPC 日收 × 当月 CAPE ÷ 当月均价
  ecyDaily: 'server', // 100 / 日频 CAPE − 当日实际 10Y
  btcSharpe1y: 'server', // 滚动一年夏普
  btcSupplyDensity: 'server', // 7 日均线
  btcVolume: 'server', // BTC 成交量 ÷ 1e3 → 千 BTC
  btcRealizedLoss: 'server', // 7 日已实现亏损 ÷ 持仓成本 × 100
  rampTokenSpend: 'server', // 各厂商指数相加
  rampTokenVolume: 'server',
  rampTokenSpend4w: 'server', // 相加后 4 周均
  rampTokenVolume4w: 'server',
  rampTokenShareAnthropic: 'server', // 厂商 ÷ 合计
  rampTokenShareOpenai: 'server',
  rampTokenShareGoogle: 'server',
  jpCallRate: 'server', // 日频拆借利率求月均
  jpDepositBeta: 'server', // 累计变动之比
  jpDepositDelta: 'server',
  jpCallDelta60: 'server',
  jpLoanDepositSpread: 'server', // 日本银行利差四条:锚在 JGB 2Y 的日期上、月频腿前向填充
  jp2yMinusDeposit: 'server',
  jpCallMinusDeposit: 'server',
  jp2yMinusCall: 'server',
  oisHikes3m: 'server', // 由 OIS 曲线推算
  oisHikes6m: 'server',
  oisHikes12m: 'server',
  oisHikes2y: 'server',
  rstarSepImplied: 'server', // 点阵图长期利率 − 2%
  lProxyHlwT5yifr: 'server', // HLW r* + 5y5y
  expShort10Kw: 'server', // KW 拟合 10Y − 期限溢价(拟合那条没对外发)
  gex: 'server', // 美元 ÷ 1e8 → 亿美元
  usdjpyRv21: 'server', // 21 日对数收益标准差 × √252
  cftcJpy: 'server', // 多头 − 空头
  jpMarginBuyYoy: 'server', // 52 周前同一周比
  marginDebtYoy: 'server', // FINRA 借方余额同比
  jpFlowOutBonds: 'server', // 周净额 52 周滚动求和,億円 → 兆円
  jpFlowOutEquity: 'server',
  jpFlowInEquity: 'server',
  jpFlowInBonds: 'server',
  vixCotAm: 'server', // 净持仓占未平仓 %
  vixCotLm: 'server',
};
