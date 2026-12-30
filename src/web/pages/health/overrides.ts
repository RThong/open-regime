// 「数据健康」的单条例外:默认门槛按频率给(shared/calc/freshness 的 DEFAULT_LAG),这里只放不合默认的那几条。
// 单独一张表、不往注册表加字段:健康检查是旁路功能,不动现有序列定义。
import type { LagRule } from '../../../shared/calc/freshness';
import type { SeriesKey } from '../../../shared/regimeSeries';

export type HealthOverride = {
  /** 改门槛:发布本来就慢 / 不规律的序列 */
  rule?: LagRule;
  /** 本来就会好几天不变的阶梯序列(政策利率、按月填的派生量、标记序列):跳过「末尾 5 点相同」检查 */
  flatOk?: true;
  /** 已知结构性缺口(换源才能修):照常显示最新日期,状态记「不判」 */
  skip?: true;
  /** 写在备注列的说明(为什么放宽 / 已知停更原因) */
  note?: string;
};

// 门槛按 2026-11-17 全量库回测定:过去两年每个工作日当「今天」按规则判一遍,看各序列误报多少天。
// 日本连休(新年 12-31~1-3、黄金周、秋分前后)常连停 3 个工作日,默认「落后 2 个算偏晚」两年误报 10 天
const JP_DAILY: HealthOverride = { rule: { late: 4, stale: 7 }, note: '日本连休常连停 3 个工作日' };

// 键限定为注册表里 /api/regime 的序列键:拼错编译期就报
// AI 买方合计 ROIC / WACC:点落在日历季末(不是季初),五家财报季末后 3~6 周到齐 → 正常时最新点最多落后约 130 天。
// 默认季频门槛按季初算、要 220 天才报;最新季丢了(缓存层一直沿用上一份,图上标「沿用上次」)也得在 150 天内报出来
const BUYER_QUARTERLY: HealthOverride = {
  rule: { late: 150, stale: 200 },
  note: '点在季末;最新季丢失时图上标「沿用上次」',
};

const RAMP_TOKEN: HealthOverride = { rule: { late: 17, stale: 24 }, note: '周五的点约 6 天后才上页面' };

const JP_OIS_HISTORY: HealthOverride = { skip: true, note: '一次性回填的历史段,止于 2026-12-28,之后看 JSCC 那条' };

const HEALTH_OVERRIDES: { [K in SeriesKey]?: HealthOverride } = {
  // 点在月末,报告一年两期(5 月 / 11 月中旬)、数据截止在发布前约两周 → 下一期出来前最多落后约 7 个半月
  spxFwdPe: { rule: { late: 235, stale: 290 }, note: '美联储报告一年两期,之后看 FactSet 那条' },
  // 圣诞 + 元旦连停两周(12-18 之后下一期 01-08),点在发布前一天 → 正常最多落后 22 天
  spxFwdPeFactset: { rule: { late: 24, stale: 38 }, note: '感恩节、圣诞、部分夏季周不发' },
  erpFwdNominal: { rule: { late: 24, stale: 38 }, note: '跟 FactSet 周报' },
  erpFwdReal: { rule: { late: 24, stale: 38 }, note: '跟 FactSet 周报' },
  buyerRoic: BUYER_QUARTERLY,
  buyerRoicMarginal: BUYER_QUARTERLY,
  buyerNopatMargin: BUYER_QUARTERLY,
  buyerTurnover: BUYER_QUARTERLY,
  buyerWacc: BUYER_QUARTERLY,
  fedTargetUpper: { flatOk: true },
  fedTargetLower: { flatOk: true },
  iorb: { flatOk: true },
  // 两次议息之间 SOFR 定盘常连着好几天同一个数
  sofr: { flatOk: true },
  repoStress: { flatOk: true },
  repoUsage: { flatOk: true, note: '平时多为 0' },
  weekendFlag: { flatOk: true },
  // 纳指 100 只有约 100 只成分,行情好时常连着多天没有一只创 52 周新低
  ndxNewLows52w: { flatOk: true, note: '行情好时常连着多天为 0' },
  oilRollCrack: { flatOk: true },
  oilRollBrentWti: { flatOk: true },
  // 拆借月均 − 存款挂牌:两腿都按月,日线上一个月内不变
  jpCallMinusDeposit: { flatOk: true, ...JP_DAILY },
  // 日本市场的日频序列(曲线那几档见下方 PATTERNS)
  jgbVix: JP_DAILY,
  mufg: JP_DAILY,
  jp2yMinusDeposit: JP_DAILY,
  jp2yMinusCall: JP_DAILY,
  jpReal10: JP_DAILY,
  jpNom10Jgbi: JP_DAILY,
  jpBei10: JP_DAILY,
  jpOis1m: JP_DAILY,
  jpOis3m: JP_DAILY,
  jpOis6m: JP_DAILY,
  jpOis1y: JP_DAILY,
  jpOis10y: JP_DAILY,
  jpOis1yDtcc: JP_OIS_HISTORY,
  jpOis10yDtcc: JP_OIS_HISTORY,
  // DTCC 通胀掉期:一天不足 3 笔不出点,美国假日前后常连缺 2~3 天(两年回测最长 3)
  zcis1y: { rule: { late: 4, stale: 7 }, note: '成交少的日子不出点' },
  zcis2y: { rule: { late: 4, stale: 7 }, note: '成交少的日子不出点' },
  // 中島上智的模型估计:发布 2~4 个月一次、不规律(判停更看 GitHub commit,见 docs/data-sources.md)
  jpTp10Nakajima: { rule: { late: 70, stale: 110 }, note: '2~4 个月发一次' },
  jpExpShort10Nakajima: { rule: { late: 70, stale: 110 }, note: '2~4 个月发一次' },
  // IMF PortWatch 本身约滞后 5 天(AIS 推算后批量更新)
  hormuzTransits: { rule: { late: 7, stale: 10 }, note: '源滞后约 5 天' },
  hormuzTankers: { rule: { late: 7, stale: 10 }, note: '源滞后约 5 天' },
  // 持续申领比首次申领晚一周发(截至周六的那周,12 天后的周四才公布),点标周五 → 刚发布就落后 13 天、下次发布前到 20 天;
  // 周频默认 14 天算偏晚,每周有大半时间误报。假日顺延一天,留到 21 天
  continuingClaims: { rule: { late: 21, stale: 28 }, note: '比首次申领晚一周发,常落后 13~20 天' },
  // BOJ 存量贷款约定利率滞后约 2 个月才发(docs/data-sources.md「日本银行 统计 API」)
  jpLoanRateStock: { rule: { late: 130, stale: 160 }, note: '滞后约 2 个月发' },
  jpLoanDepositSpread: { rule: { late: 130, stale: 160 }, note: '跟存量贷款利率,滞后约 2 个月' },
  // KW 源(联储理事会)每周更新一次,周二前后补到上周五 → 更新前常落后 5~6 个工作日
  tp10Kw: { rule: { late: 7, stale: 12 }, note: '源每周更新一次' },
  expShort10Kw: { rule: { late: 7, stale: 12 }, note: '源每周更新一次' },
  // HLW 季频、日期记季初,发布再滞后一个多季度 → 新一期出来前常落后 230~250 天
  rstarHlwCurrent: { rule: { late: 260, stale: 330 }, note: '日期记季初,发布滞后一个多季度' },
  lProxyHlwT5yifr: { rule: { late: 260, stale: 330 }, note: '跟 HLW r*' },
  // Ramp token 周(周六~周五)点标周五,约 6 天后才上页面 → 下一期出来前常落后 13 天;周频默认 14 天算偏晚,晚一天就误报
  rampTokenSpend: RAMP_TOKEN,
  rampTokenVolume: RAMP_TOKEN,
  rampTokenSpend4w: RAMP_TOKEN,
  rampTokenVolume4w: RAMP_TOKEN,
  rampTokenShareAnthropic: RAMP_TOKEN,
  rampTokenShareOpenai: RAMP_TOKEN,
  rampTokenShareGoogle: RAMP_TOKEN,
  // aiChain KNOWN_GAPS['ORCL.cogs']:2011 后不报标准营业成本科目,库里只剩 2011 年前的旧行
  'fund:ORCL:gm': { skip: true, note: '已知缺口:2011 后不报标准营业成本,毛利率算不出' },
};

// 曲线 / CDS 这类非 regime 的 id 编译期查不了拼写,改由 overrides.test 核对每条规则至少对上一条注册表 id
export const PATTERNS: [RegExp, HealthOverride][] = [
  [/^jgb\d+y$/, JP_DAILY],
  // ICE BofA 利差只到 0.01、短端美债在两次议息之间常连 5 天同一个数:真实的不变,不是源停了
  [/^credit:/, { flatOk: true }],
  [/^ust(1m|3m)$/, { flatOk: true }],
  // 标普行业宽度:小行业只有约 20 只成分,占比连着 5 天以上不变很常见(能源股历史上 235 次)
  [/^spxSec\w+200$/, { flatOk: true }],
  // DTCC 成交披露:有成交才有点。2026 下半年最长隔 2 个工作日,更早一年最长隔过 11 天
  [/^cds:SoftBank \(JPY\)$/, { rule: { late: 4, stale: 8 }, note: '成交稀,有成交才有点' }],
];

// 查表入口:页面拿的是注册表 id(普通字符串,含曲线 / 期权等非 regime 的),放宽成按字符串查
const BY_ID: Readonly<Record<string, HealthOverride | undefined>> = HEALTH_OVERRIDES;

/** 规则表与逐条表合并,逐条的优先。 */
export function healthOverride(id: string): HealthOverride | undefined {
  const matched = PATTERNS.filter(([re]) => re.test(id)).map(([, o]) => o);
  const own = BY_ID[id];
  if (!matched.length) return own;

  return Object.assign({}, ...matched, own);
}
