// AI 链买方(MSFT GOOGL AMZN META ORCL)合计 ROIC 与 WACC。口径对齐中金 2026-11-09 研报的复算:
//  · 五家**先求和再相除**,TTM;按日历季度对齐(财季期末往前挪 15 天落到哪个日历季度,ORCL 的 2/5/8/11 月末也归位)。
//  · NOPAT = 营业利润 ×(1 − 有效税率),税率 = 所得税 ÷(净利 + 所得税),夹在 0~1;税前利润 ≤ 0 时记 0。
//  · 投入资本 = 股东权益 + 债务 + 商业票据 + 融资租赁 + 经营租赁(经营租赁 2019 年才进资产负债表,故从 2019 起)。
//  · 边际 ROIC = TTM NOPAT 同比增量 ÷ 投入资本同比增量。
// 复算对账(2026-12,中金在括号里):周转率 2023Q1 105%(109%)→ 2026Q3 65%(66%);ROIC 14.7%(15%);
// 边际 ROIC 2024Q2 高点 47%(44%),2026Q3 7.7%(6.1%)。2019~2023 周转率比中金低约 3 个百分点:ORCL 只在年报列经营租赁,
// 这里缺季沿用年报值(最多 4 季)。
// ⚠️ 流量取**最新申报**(含重述)的值:历史会被事后回改,不是当时看到的数。
// ⚠️ 季度值落在日历季末,但财报季末后 3~6 周才发:逐日对比(回测 / 扫描)要按发布日错开(见 AGENTS.md「无前视」)。
import type { CompanyFacts, FactRow } from './secFundamentals';

type Point = { date: string; value: number };

/**
 * 写死五家,不跟 aiChain 的 isAggregateMember 走:那是 FCF 合计线的名单,哪天加一家这里会悄悄变成六家(标签与说明写的是五家),
 * 合计序列首日也会变晚、被缓存的截短判据永久拒收。要改名单就连同说明一起改
 */
export const BUYER_TICKERS = ['MSFT', 'GOOGL', 'AMZN', 'META', 'ORCL'] as const;

/** 一家公司一个日历季度的原始读数(单季流量 + 期末存量 + 股数);缺的科目不出现。JSON 友好,进 live 缓存与盘上快照 */
export type BuyerQuarter = {
  q: string; // 2026Q3
  date: string; // 日历季末 2026-09-30
  rev?: number;
  op?: number;
  tax?: number;
  ni?: number;
  eq?: number;
  debt?: number;
  cp?: number;
  lease?: number;
  oplease?: number;
  shares?: number; // 稀释股数,已按之后的拆股折算到现在的口径
};

const DUR_TAGS = {
  rev: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet'],
  op: ['OperatingIncomeLoss'],
  tax: ['IncomeTaxExpenseBenefit'],
  ni: ['NetIncomeLoss'],
} as const;

// 存量:每档是「这几个 tag 同期都有就相加」,靠前的档优先
const INST_TAGS = {
  eq: [['StockholdersEquity']],
  cp: [['CommercialPaper'], ['ShortTermBorrowings']],
  lease: [['FinanceLeaseLiability'], ['FinanceLeaseLiabilityNoncurrent', 'FinanceLeaseLiabilityCurrent']],
  oplease: [['OperatingLeaseLiability'], ['OperatingLeaseLiabilityNoncurrent', 'OperatingLeaseLiabilityCurrent']],
} as const;

/**
 * 已登记的拆股(生效日、倍数)。股数由「净利 ÷ 稀释 EPS」按**首次申报**的值反推(申报原值,拆股前的报表是拆股前股数),
 * 首次申报早于拆股的乘上倍数 → 统一到拆股后口径;股价用 Yahoo close,它每次拆股都把全段历史按拆股调整 → 也是拆股后口径。
 * 两边同口径,市值才不跳。2026-12 核对:AMZN 2022Q1 10.17B 股 × 163.00 = 1.66T、2022Q2 10.14B × 106.21 = 1.08T;
 * GOOGL 2022Q1 13.35B × 139.07 = 1.86T、2022Q2 13.22B × 108.96 = 1.44T,拆股前后没有 20 倍跳变。
 * 漏登记的拆股会让股数一季跳几倍 —— sharesByQuarter 会抛错,不会静默算错。
 */
export const SPLITS: Record<string, [string, number][]> = {
  AMZN: [['2022-06-06', 20]],
  GOOGL: [['2022-07-18', 20]],
};

const DAY = 86_400_000;
function days(start: string, end: string) {
  return (Date.parse(end) - Date.parse(start)) / DAY;
}

/** 财季期末 → 日历季度(往前挪 15 天容错) */
export function calQuarter(end: string): string {
  const d = new Date(Date.parse(end) - 15 * DAY);
  return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

const QUARTER_END = ['03-31', '06-30', '09-30', '12-31'];
export function quarterEnd(q: string): string {
  return `${q.slice(0, 4)}-${QUARTER_END[Number(q[5]) - 1]}`;
}

/** q 往前(负)/ 往后数 n 个季度 */
export function shiftQuarter(q: string, n: number): string {
  const i = Number(q.slice(0, 4)) * 4 + Number(q[5]) - 1 + n;
  return `${Math.floor(i / 4)}Q${(i % 4) + 1}`;
}

function rowsOf(cf: CompanyFacts, tag: string, unit = 'USD'): FactRow[] {
  return cf.facts?.['us-gaap']?.[tag]?.units?.[unit] ?? [];
}

/** 同一区间多次申报:latest = 取最新(重述后),否则取首次申报 */
function byPeriod(rows: FactRow[], latest = true): Map<string, FactRow> {
  const sorted = rows.toSorted((a, b) => a.filed.localeCompare(b.filed));
  const ordered = latest ? sorted : sorted.toReversed();

  return new Map(ordered.map((r) => [`${r.start ?? ''}|${r.end}`, r]));
}

/** 单季流量:直接的 ~3 个月区间;缺的季度用「全年 − 同起点 9 个月」推出。多 tag 按季度合并,靠前的 tag 优先 */
function quarterly(cf: CompanyFacts, tags: readonly string[]): Map<string, number> {
  const perTag = tags.map((tag) => {
    const facts = [...byPeriod(rowsOf(cf, tag)).values()].filter((f) => f.start);
    const direct = facts.filter((f) => days(f.start!, f.end) >= 80 && days(f.start!, f.end) <= 100);
    const fromAnnual = facts
      .filter((f) => days(f.start!, f.end) >= 350 && days(f.start!, f.end) <= 380)
      .flatMap((y) => {
        const nine = facts.find(
          (f) => f.start === y.start && days(f.start!, f.end) >= 260 && days(f.start!, f.end) <= 290,
        );
        return nine ? [[y.end, y.val - nine.val] as const] : [];
      });
    // 直接的单季优先于推出来的
    return new Map([...fromAnnual, ...direct.map((f) => [f.end, f.val] as const)]);
  });
  const merged = new Map(perTag.toReversed().flatMap((m) => [...m]));

  return new Map([...merged].map(([end, v]) => [calQuarter(end), v]));
}

/** 期末存量:每档的 tag 同期都有才相加;靠前的档优先 */
function instant(cf: CompanyFacts, combos: readonly (readonly string[])[]): Map<string, number> {
  const perCombo = combos.map((combo) => {
    const series = combo.map(
      (tag) => new Map([...byPeriod(rowsOf(cf, tag)).values()].filter((f) => !f.start).map((f) => [f.end, f.val])),
    );
    const ends = [...series[0].keys()].filter((e) => series.every((s) => s.has(e)));
    return new Map(ends.map((e) => [e, series.reduce((sum, s) => sum + s.get(e)!, 0)] as const));
  });
  const merged = new Map(perCombo.toReversed().flatMap((m) => [...m]));

  return new Map([...merged].map(([end, v]) => [calQuarter(end), v]));
}

function single(cf: CompanyFacts, tag: string): Map<string, number> {
  return instant(cf, [[tag]]);
}

/**
 * 债务:总额 tag(LongTermDebt)优先;否则「长期部分 + 流动部分(季报常不单列,缺按 0)」。
 * 各家写法不同:ORCL 用 LongTermNotesAndLoans / LongTermNotesPayable + NotesPayableCurrent,
 * GOOGL 部分季度只有 LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities。缺季度的沿用由 aggregate 管。
 */
function debtOf(cf: CompanyFacts): Map<string, number> {
  const nonc = new Map([
    ...single(cf, 'DebtLongtermAndShorttermCombinedAmount'),
    ...single(cf, 'LongTermNotesAndLoans'),
    ...single(cf, 'LongTermNotesPayable'),
    ...single(cf, 'LongTermDebtNoncurrent'),
  ]);
  const curr = new Map([...single(cf, 'NotesPayableCurrent'), ...single(cf, 'LongTermDebtCurrent')]);
  const parts = new Map([...nonc].map(([q, v]) => [q, v + (curr.get(q) ?? 0)]));
  // 总额报 0 而分项有正值的,不信总额:ORCL 只有 FY22 10-K 一条 LongTermDebt = 0(2022-05-31),
  // 会盖掉同期 758 亿的票据(周转率那季冒到 119%、边际 ROIC 翻成负)
  const total = [...single(cf, 'LongTermDebt')].filter(([q, v]) => v !== 0 || !((parts.get(q) ?? 0) > 0));

  // 这个 tag 本身含融资租赁(GOOGL 2024Q1:13.672 = 债务 12 + 融资租赁 1.672),而投入资本另加了融资租赁 → 扣掉同期那份
  const lease = instant(cf, INST_TAGS.lease);
  const withLease = [...single(cf, 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities')].map(
    ([q, v]) => [q, v - (lease.get(q) ?? 0)] as const,
  );

  return new Map([...withLease, ...parts, ...total]);
}

/**
 * 稀释股数 = 单季净利 ÷ 单季稀释 EPS(都取**首次申报**的值),再乘上首次申报之后发生的拆股倍数。
 * 不用 WeightedAverageNumberOfDilutedSharesOutstanding:GOOGL / META 多类股,companyfacts 里 2023 年前没有不分类别的值;
 * EPS 各类股相同,反推出来就是合计股数。2017 年起(更早的拆股没登记,也用不到)。
 * 只收单季 EPS:财年 Q4 只有年报(全年 EPS),那季没有股数,WACC 里沿用上一季(见 aggregateWacc;股数一季通常变不到 1%,
 * 对市值权重的影响可忽略 —— 用户 2026-12-13 定)。
 */
export function sharesByQuarter(cf: CompanyFacts, ticker: string): Map<string, number> {
  const ni = byPeriod(rowsOf(cf, 'NetIncomeLoss'), false);
  const eps = byPeriod(rowsOf(cf, 'EarningsPerShareDiluted', 'USD/shares'), false);
  const splits = SPLITS[ticker] ?? [];

  const points = [...eps.values()]
    .filter((e) => e.start && e.end >= '2017-01-01' && days(e.start, e.end) <= 100 && e.val !== 0)
    .flatMap((e) => {
      const n = ni.get(`${e.start}|${e.end}`);
      if (!n) return [];
      const filed = [n.filed, e.filed].toSorted()[1];
      const factor = splits.filter(([d]) => d > filed).reduce((f, [, r]) => f * r, 1);
      return [[calQuarter(e.end), (n.val / e.val) * factor] as const];
    })
    .toSorted(([a], [b]) => a.localeCompare(b));

  const jump = points.find(([, v], i) => i > 0 && (v / points[i - 1][1] > 1.33 || v / points[i - 1][1] < 0.75));
  if (jump) throw new Error(`${ticker} 稀释股数在 ${jump[0]} 跳变:疑似未登记的拆股,补进 SPLITS`);

  return new Map(points);
}

/** 一家公司 companyfacts → 按日历季度排好的原始读数 */
export function extractBuyer(cf: CompanyFacts, ticker: string): BuyerQuarter[] {
  const fields = {
    ...Object.fromEntries(Object.entries(DUR_TAGS).map(([k, tags]) => [k, quarterly(cf, tags)])),
    ...Object.fromEntries(Object.entries(INST_TAGS).map(([k, combos]) => [k, instant(cf, combos)])),
    debt: debtOf(cf),
    shares: sharesByQuarter(cf, ticker),
  } as Record<Exclude<keyof BuyerQuarter, 'q' | 'date'>, Map<string, number>>;
  const quarters = [...new Set(Object.values(fields).flatMap((m) => [...m.keys()]))].toSorted();

  return quarters.map((q) => ({
    q,
    date: quarterEnd(q),
    ...Object.fromEntries(Object.entries(fields).flatMap(([k, m]) => (m.has(q) ? [[k, m.get(q)]] : []))),
  }));
}

type Field = Exclude<keyof BuyerQuarter, 'q' | 'date'>;

/** q 那季的存量;缺就往前找最多 maxStale 季。找不到 → undefined */
function stock(rows: Map<string, BuyerQuarter>, q: string, field: Field, maxStale: number): number | undefined {
  const hit = Array.from({ length: maxStale + 1 }, (_, i) => rows.get(shiftQuarter(q, -i))?.[field]).find(
    (v) => v !== undefined,
  );
  return hit;
}

function ttm(rows: Map<string, BuyerQuarter>, q: string, field: Field): number | undefined {
  const vals = [0, 1, 2, 3].map((i) => rows.get(shiftQuarter(q, -i))?.[field]);
  return vals.every((v) => v !== undefined) ? vals.reduce((a, b) => a! + b!, 0) : undefined;
}

/** 一家公司一季的 TTM 损益 + 期末投入资本拆分;缺必需项 → undefined */
function companyQuarter(rows: Map<string, BuyerQuarter>, q: string) {
  const [op, rev, tax, ni] = (['op', 'rev', 'tax', 'ni'] as const).map((f) => ttm(rows, q, f));
  const eq = rows.get(q)?.eq;
  // 债务:缺季沿用最多 2 季(ORCL 2026Q3 的票据在自定义 tag 里);近 8 季都没报过 = 没有债务,按 0
  // (META 2022 前没有长期债;它 2013 年前后报过的一笔不能拿来往后沿用);报过但断了 3~8 季 = 缺数
  const debt = stock(rows, q, 'debt', 2) ?? (stock(rows, q, 'debt', 8) === undefined ? 0 : undefined);
  // 经营租赁只在 10-K 里列的季度不少(ORCL),沿用最多 4 季;融资租赁 / 商业票据量小,找不到按 0
  const oplease = stock(rows, q, 'oplease', 4);
  if ([op, rev, tax, ni, eq, debt, oplease].some((v) => v === undefined)) return undefined;

  const pre = ni! + tax!;
  // 税前利润 ≤ 0 时税率记 0(NOPAT = 营业利润),同 FinanceToolkit 的口径(用户 2026-12-13 定)。
  // 已知触发:AMZN 2022Q4 的 TTM 税前为负(持有 Rivian 的营业外亏损),照公式会得 54% 砍掉一半营业利润;
  // 记 0 后该点合计利润率略偏高,在显示区间边缘,不处理
  const rate = pre > 0 ? Math.min(Math.max(tax! / pre, 0), 1) : 0;
  const otherDebt = debt! + (stock(rows, q, 'cp', 4) ?? 0) + (stock(rows, q, 'lease', 4) ?? 0) + oplease!;

  return { nopat: op! * (1 - rate), rev: rev!, rate, eq: eq!, debt: otherDebt };
}

export type BuyerSet = Record<string, BuyerQuarter[]>;
type CompanyQ = NonNullable<ReturnType<typeof companyQuarter>>;

/** 每个日历季度、每家公司的读数;五家缺任何一家的季度不出。只从五家都开始报经营租赁的那季起 */
function perQuarter(set: BuyerSet): { q: string; firms: Record<string, CompanyQ> }[] {
  const maps = Object.entries(set).map(([t, rows]) => [t, new Map(rows.map((r) => [r.q, r]))] as const);
  const start = maps
    .map(([, m]) => [...m.values()].find((r) => r.oplease !== undefined)?.q ?? '9999Q9')
    .toSorted()
    .at(-1)!;
  const quarters = [...new Set(maps.flatMap(([, m]) => [...m.keys()]))].filter((q) => q >= start).toSorted();

  return quarters.flatMap((q) => {
    const firms = maps.map(([t, m]) => [t, companyQuarter(m, q)] as const);
    return firms.every(([, c]) => c) ? [{ q, firms: Object.fromEntries(firms) as Record<string, CompanyQ> }] : [];
  });
}

export type RoicSeries = { roic: Point[]; marginal: Point[]; margin: Point[]; turnover: Point[] };

/** 合计 ROIC / 边际 ROIC / 税后经营利润率 / 资本周转率(都是 %) */
export function aggregateRoic(set: BuyerSet): RoicSeries {
  const sums = perQuarter(set).map(({ q, firms }) => {
    const cs = Object.values(firms);
    return {
      q,
      date: quarterEnd(q),
      nopat: cs.reduce((s, c) => s + c.nopat, 0),
      rev: cs.reduce((s, c) => s + c.rev, 0),
      ic: cs.reduce((s, c) => s + c.eq + c.debt, 0),
    };
  });
  const byQ = new Map(sums.map((s) => [s.q, s]));
  const pct = (f: (s: (typeof sums)[number]) => number | undefined) =>
    sums.flatMap((s) => {
      const v = f(s);
      return v === undefined || !Number.isFinite(v) ? [] : [{ date: s.date, value: v * 100 }];
    });

  return {
    roic: pct((s) => s.nopat / s.ic),
    margin: pct((s) => s.nopat / s.rev),
    turnover: pct((s) => s.rev / s.ic),
    marginal: pct((s) => {
      const prev = byQ.get(shiftQuarter(s.q, -4));
      return prev && s.ic !== prev.ic ? (s.nopat - prev.nopat) / (s.ic - prev.ic) : undefined;
    }),
  };
}

/** 序列在 date 当天或之前最近的一点,最多回看 maxDays 天 */
function asOf(points: Point[], date: string, maxDays: number): number | undefined {
  const hit = points.findLast((p) => p.date <= date);
  return hit && days(hit.date, date) <= maxDays ? hit.value : undefined;
}

/** 日收盘 → 周收盘(每周最后一个交易日),键 = 该周周一 */
function weekly(points: Point[]): Map<string, Point> {
  const monday = (d: string) => {
    const t = Date.parse(d);
    return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
  };
  return new Map(points.map((p) => [monday(p.date), p]));
}

/** 截至 date 的 104 周简单收益 β(对 SPY);重叠周不足 80 → undefined */
export function beta(stock: Point[], market: Point[], date: string, weeks = 104): number | undefined {
  const s = weekly(stock.filter((p) => p.date <= date));
  const m = weekly(market.filter((p) => p.date <= date));
  const keys = [...s.keys()].filter((k) => m.has(k)).slice(-(weeks + 1));
  const ret = (w: Map<string, Point>) => keys.slice(1).map((k, i) => w.get(k)!.value / w.get(keys[i])!.value - 1);
  const [rs, rm] = [ret(s), ret(m)];
  if (rs.length < 80) return undefined;

  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const [ms, mm] = [mean(rs), mean(rm)];
  const cov = rs.reduce((a, x, i) => a + (x - ms) * (rm[i] - mm), 0);
  const varM = rm.reduce((a, x) => a + (x - mm) ** 2, 0);

  return cov / varM;
}

export type WaccInputs = {
  prices: Record<string, Point[]>; // 拆股调整后的日收盘(Yahoo close),与股数同口径
  spy: Point[];
  rf: Point[]; // 10Y 国债 %
  erp: Point[]; // Damodaran 隐含 ERP %,月初一点
  kd: Point[]; // 债务成本 %(Moody's Aaa / Baa 收益率均值)
};

/**
 * 合计 WACC(%,季末一点):每家 WACC = E/V·(Rf + β·ERP) + D/V·Kd·(1 − 税率),再按 V 加权。
 * E = 稀释股数 × 季末收盘;D = 投入资本里权益以外的部分(债务 + 商业票据 + 租赁,账面);税率同 NOPAT。
 * 缺任一家或任一市场腿的季度不出。
 */
export function aggregateWacc(set: BuyerSet, m: WaccInputs): Point[] {
  return perQuarter(set).flatMap(({ q, firms }) => {
    const date = quarterEnd(q);
    // ERP 取季末次日(下月 1 日)那一点:Damodaran 月初值是按上月末指数算的,正对季末;
    // 源里偶缺一个月(2024-09 那行不存在),取次月也绕开了。还没发布时退回上月初(≤ 45 天)
    const nextDay = new Date(Date.parse(date) + DAY).toISOString().slice(0, 10);
    const [rf, erp, kd] = [asOf(m.rf, date, 7), asOf(m.erp, nextDay, 45), asOf(m.kd, date, 7)];
    if (rf === undefined || erp === undefined || kd === undefined) return [];

    const parts = Object.entries(firms).map(([t, c]) => {
      const rows = new Map(set[t].map((r) => [r.q, r]));
      // 财年 Q4 没有单季 EPS → 没有股数,沿用上一季(最多往前找 2 季)
      const shares = stock(rows, q, 'shares', 2);
      const price = asOf(m.prices[t] ?? [], date, 7);
      const b = beta(m.prices[t] ?? [], m.spy, date);
      if (shares === undefined || price === undefined || b === undefined) return undefined;

      const e = shares * price;
      return { v: e + c.debt, cost: e * (rf + b * erp) + c.debt * kd * (1 - c.rate) };
    });
    if (parts.some((p) => !p)) return [];

    const v = parts.reduce((s, p) => s + p!.v, 0);
    return [{ date, value: parts.reduce((s, p) => s + p!.cost, 0) / v }];
  });
}
