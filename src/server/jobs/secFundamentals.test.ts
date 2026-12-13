import { describe, test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { migrate } from '../storage/db';
import { getMarketSeries, getSecFundamentals } from '../storage/repository';
import { updateSecFundamentals } from './secFundamentals';
import type { CompanyFacts } from '../analytics/secFundamentals';

function freshDb(): Database {
  const db = new Database(':memory:');
  migrate(db);
  return db;
}

// 一年四期 YTD(四个科目齐全),够算出一个 TTM 点。四期累计 → 单季各为 1/4。
// accn 与 filingOf 生成的一致 —— 真实 companyfacts 里两者本就是同一个号。
function ytd(vals: [number, number, number, number]) {
  return {
    units: {
      USD: [
        {
          start: '2025-01-27',
          end: '2025-04-27',
          val: vals[0],
          accn: 'accn-2025-05-28',
          form: '10-Q',
          filed: '2025-05-28',
        },
        {
          start: '2025-01-27',
          end: '2025-07-27',
          val: vals[1],
          accn: 'accn-2025-08-27',
          form: '10-Q',
          filed: '2025-08-27',
        },
        {
          start: '2025-01-27',
          end: '2025-10-26',
          val: vals[2],
          accn: 'accn-2025-11-19',
          form: '10-Q',
          filed: '2025-11-19',
        },
        {
          start: '2025-01-27',
          end: '2026-01-25',
          val: vals[3],
          accn: 'accn-2026-02-25',
          form: '10-K',
          filed: '2026-02-25',
        },
      ],
    },
  };
}

/** 上一年四期 + 新的一季(2026-04-26),用来验「真的吃进了新一期」。 */
function nextQ(fy: number) {
  return {
    units: {
      USD: [
        ...ytd([fy / 4, fy / 2, (fy * 3) / 4, fy]).units.USD,
        {
          start: '2026-01-26',
          end: '2026-04-26',
          val: fy / 4,
          accn: 'accn-2026-05-20',
          form: '10-Q',
          filed: '2026-05-20',
        },
      ],
    },
  };
}

function cumulative(fy: number): [number, number, number, number] {
  return [fy / 4, fy / 2, (fy * 3) / 4, fy];
}

function facts(ocfFy: number, capexFy: number): CompanyFacts {
  return {
    facts: {
      'us-gaap': {
        Revenues: ytd([25e9, 50e9, 75e9, 100e9]),
        CostOfRevenue: ytd([10e9, 20e9, 30e9, 40e9]),
        NetCashProvidedByUsedInOperatingActivities: ytd(cumulative(ocfFy)),
        PaymentsToAcquirePropertyPlantAndEquipment: ytd(cumulative(capexFy)),
      },
    },
  };
}

// NVDA 是卖方、MSFT 是买方(见 shared/aiChain 的 side):两家给不同 FCF,才能验出合计只汇买方。
const NVDA_FACTS = facts(80e9, 4e9); // FCF = 76,000 百万
const MSFT_FACTS = facts(50e9, 20e9); // FCF = 30,000 百万
const MSFT_CIK = '789019';
const NVDA_CIK = '1045810';

/** 合法但一条 fact 都没有的实例:兜底跑完仍拿不到新一期,该报红。 */
const EMPTY_INSTANCE = '<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance"></xbrl>';

/** 带一条 Google Cloud 分部收入的最小实例(真实形态:单维度、分部轴、单季 context)。 */
function cloudInstance(start: string, end: string) {
  return `<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance">
<unit id="usd"><measure>iso4217:USD</measure></unit>
<context id="c-cloud"><entity><identifier scheme="s">0001652044</identifier><segment>
  <xbrldi:explicitMember dimension="us-gaap:StatementBusinessSegmentsAxis">goog:GoogleCloudMember</xbrldi:explicitMember>
</segment></entity><period><startDate>${start}</startDate><endDate>${end}</endDate></period></context>
<us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax contextRef="c-cloud" unitRef="usd">17664000000</us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax>
</xbrl>`;
}

/** 无实例可读:兜底分支若被触发就抛,让「本该不走兜底」的测试失败而不是静默通过。 */
async function noInstance(): Promise<string> {
  throw new Error('本轮不该读申报实例');
}

function filingOf(filed: string | null) {
  return filed ? { filed, form: '10-Q', accn: `accn-${filed}` } : null;
}

function stubFetcher(filed: string | null, onFacts?: (cik: string) => void) {
  return {
    latestFiling: async () => filingOf(filed),
    companyFacts: async (cik: string) => {
      onFacts?.(cik);
      return cik === MSFT_CIK ? MSFT_FACTS : NVDA_FACTS;
    },
    filingInstance: noInstance,
  };
}

// 一卖一买,且两者都在启用名单里。
const BOTH = { tickers: ['NVDA', 'MSFT'], activeTickers: ['NVDA', 'MSFT'] };
const SELLER_ONLY = { tickers: ['NVDA'], activeTickers: ['NVDA'] };

/** 夹具没带融资科目时买方必报的那条(见「买方库里一行融资科目都没有」用例)。 */
const NO_FIN = /库里没有融资科目行/;

describe('sec fundamentals job', () => {
  test('首次跑:落单季行 + 每家三条派生量', async () => {
    const db = freshDb();
    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    expect(r.fetched).toEqual(['NVDA', 'MSFT']);
    expect(getSecFundamentals(db, 'NVDA')).toHaveLength(16); // 4 科目 × 4 期
    expect(getMarketSeries(db, 'SEC_NVDA_FCF_TTM')).toEqual([{ date: '2026-01-25', value: 76_000 }]);
    // 毛利率 = (100 − 40) / 100 = 60%(两家的收入/成本相同)
    expect(getMarketSeries(db, 'SEC_NVDA_GM_TTM')).toEqual([{ date: '2026-01-25', value: 60 }]);
    db.close();
  });

  test('合计线只汇买方:卖方的 FCF 不进去', async () => {
    // §6.14 判据能否成立的关键——卖方在涨价周期里正 FCF 极大,混进来会把零轴永远垫在下方,
    // 「跌破零轴」就永远不会发生。
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    // MSFT(买方)30,000 单独成线;NVDA(卖方)的 76,000 不得混入。
    expect(getMarketSeries(db, 'SEC_BUYER_FCF_TTM')).toEqual([{ date: '2026-01-25', value: 30_000 }]);
    db.close();
  });

  test('买方一家都没启用 → 合计线为空,而非等于卖方', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    expect(getMarketSeries(db, 'SEC_NVDA_FCF_TTM')).toHaveLength(1); // 单家线照常有
    expect(getMarketSeries(db, 'SEC_BUYER_FCF_TTM')).toEqual([]); // 判据线没数据
    db.close();
  });

  test('远端 filed 不比本地新 → 跳过,不拉几 MB 的 companyfacts', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    let pulled = 0;
    const r = await updateSecFundamentals(db, {
      ...BOTH,
      fetcher: stubFetcher('2026-02-25', () => {
        pulled += 1;
      }),
    });

    expect(r.skipped).toEqual(['NVDA', 'MSFT']);
    expect(pulled).toBe(0);
    db.close();
  });

  test('submissions 拿不到定期报告申报日 → 记 failed(不是 skipped)且不拉几 MB', async () => {
    // 大盘股必然有 10-Q/10-K,拿不到说明源结构变了。归入 skipped 会变成「永远绿灯零写入」的假绿。
    const db = freshDb();
    let pulled = 0;
    const r = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: stubFetcher(null, () => {
        pulled += 1;
      }),
    });

    expect(r.skipped).toEqual([]);
    expect(r.failed[0]).toMatch(/submissions 里没有 10-Q\/10-K 申报日/);
    expect(pulled).toBe(0);
    db.close();
  });

  test('缺科目 → 每轮都报(不是只在抓到的那一轮报一次)', async () => {
    // 只给 ocf/capex,不给 revenue/cogs。行落库后水位前进,下周走 skip 分支——
    // 若体检挂在抓取那一轮,这家从此永远没有毛利率线却再也没人提。
    const db = freshDb();
    const partial = {
      latestFiling: async () => filingOf('2026-02-25'),
      companyFacts: async () => ({
        facts: {
          'us-gaap': {
            NetCashProvidedByUsedInOperatingActivities: ytd(cumulative(80e9)),
            PaymentsToAcquirePropertyPlantAndEquipment: ytd(cumulative(4e9)),
          },
        },
      }),
      filingInstance: noInstance,
    };

    const first = await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: partial });
    expect(first.failed[0]).toMatch(/最新一期\(2026-01-25\)缺\*\*判据必需\*\*科目 revenue\/cogs/);
    expect(getSecFundamentals(db, 'NVDA').length).toBeGreaterThan(0); // 拿到的行照样落库,可审计

    // 第二轮全 skip,体检仍须复发。
    const second = await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });
    expect(second.skipped).toEqual(['NVDA']);
    expect(second.failed[0]).toMatch(/最新一期\(2026-01-25\)缺\*\*判据必需\*\*科目 revenue\/cogs/);
    db.close();
  });

  test('拉到了却一行没落 → 报出来且不算 fetched;而「压根没拉过」不误报缺科目', async () => {
    const db = freshDb();

    // MSFT 拉到了但 companyfacts 是空的 → 必须报;NVDA 抛错(压根没拉过)→ 不该报缺科目。
    const r = await updateSecFundamentals(db, {
      ...BOTH,
      fetcher: {
        latestFiling: async (cik: string) => {
          if (cik === NVDA_CIK) throw new Error('network down');
          return filingOf('2026-02-25');
        },
        companyFacts: async () => ({}),
        filingInstance: async () => EMPTY_INSTANCE,
      },
    });

    expect(r.failed.some((f) => /MSFT: companyfacts 与申报实例都没贡献新一期的行/.test(f))).toBe(true);
    expect(r.fetched).toEqual([]); // 一行没落不算抓到
    expect(r.failed.some((f) => /NVDA: 最新一期/.test(f))).toBe(false); // 从没抓过 ≠ tag 有问题
    db.close();
  });

  test('库里已有历史、但新申报一行都解析不出 → 必须报(稳态下唯一会发生的形态)', async () => {
    // 这是最阴的一种:体检只看得见「库里最新一期」,而那一期仍是旧的、四科目齐全的期
    // → 体检一条不报 → failed 为空 → 状态短路成 success → 绿灯 + 水位不前进 + 每周白拉几 MB。
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    // 远端出了更新的申报,但 companyfacts 解析不出任何行(tag 全换 / SEC 改结构 / 响应降级)。
    const broken = {
      latestFiling: async () => filingOf('2026-05-20'),
      companyFacts: async () => ({}),
      filingInstance: async () => EMPTY_INSTANCE,
    };
    const r = await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: broken });

    expect(r.failed.some((f) => /NVDA: companyfacts 与申报实例都没贡献新一期的行/.test(f))).toBe(true);
    expect(r.fetched).toEqual([]);
    expect(r.rowsWritten).toBe(0);
    db.close();
  });

  test('体检按最新一期判:老季度齐全但新季度缺科目也要报', async () => {
    // 某家在新申报里把某科目换成链外 tag 时的形态:老行还在库里,只有最新一期缺。
    // 按「全历史并集」看会一条告警都不报,而 TTM 因缺季不出新点、线静默停在旧日期。
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });
    db.run(`DELETE FROM sec_fundamentals WHERE ticker = 'NVDA' AND concept = 'cogs' AND period_end = '2026-01-25'`);

    const r = await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });
    expect(r.failed.some((f) => /NVDA: 最新一期\(2026-01-25\)缺\*\*判据必需\*\*科目 cogs/.test(f))).toBe(true);
    db.close();
  });

  test('必需科目按 side 分:买方缺 cogs 不报警(它的毛利率是配角)', async () => {
    // 守卫该要求「判据真正用到的」。买方判据是 FCF(ocf−capex),毛利率由本业主导、是配角;
    // 为配角科目常驻黄灯会把真信号淹掉。卖方反过来(见上一条:NVDA 缺 cogs 要报)。
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });
    db.run(`DELETE FROM sec_fundamentals WHERE ticker = 'MSFT' AND concept = 'cogs'`);

    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    expect(r.failed.some((f) => /MSFT: 最新一期/.test(f))).toBe(false); // 买方缺 cogs → 不报
    expect(getMarketSeries(db, 'SEC_MSFT_FCF_TTM').length).toBeGreaterThan(0); // FCF 照常
    db.close();
  });

  test('已知结构性缺口(KNOWN_GAPS)完全不报 —— 换源才能修,报了也修不掉', async () => {
    // ORCL 2018 后用公司自定义 XBRL 分项披露收入成本,companyfacts 不聚合 extension。
    // 它是买方,cogs 本来就非必需;这条额外确认即使按必需算也被 KNOWN_GAPS 豁免。
    const db = freshDb();
    const opts = { tickers: ['ORCL'], activeTickers: ['ORCL'] };
    await updateSecFundamentals(db, { ...opts, fetcher: stubFetcher('2026-02-25') });
    db.run(`DELETE FROM sec_fundamentals WHERE ticker = 'ORCL' AND concept = 'cogs'`);

    const r = await updateSecFundamentals(db, { ...opts, fetcher: stubFetcher('2026-02-25') });
    expect(r.failed.some((f) => /ORCL.*cogs/.test(f))).toBe(false);
    db.close();
  });

  test('买方算不出任何 FCF 点 → 排除并报出,不让合计静默变空', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });
    db.run(`DELETE FROM sec_fundamentals WHERE ticker = 'MSFT' AND concept = 'capex'`);

    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    expect(r.failed.some((f) => /MSFT: 一个 TTM FCF 点都算不出/.test(f))).toBe(true);
    expect(getMarketSeries(db, 'SEC_MSFT_GM_TTM')).toHaveLength(1); // 毛利率照常出,只有 FCF 没了
    db.close();
  });

  test('全跳过且无变化 = 真 no-op:零写入', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });
    expect(r.seriesWritten).toBe(0);
    db.close();
  });

  test('派生量与名单脱节时,即使全跳过也会自愈重建', async () => {
    // 真实场景:手动单跑核对某家 → 加进启用名单 → 下一轮所有人都因无新申报而 skip。
    // 若重算挂在「有抓到东西」上,合计线会停在旧名单口径。这里用「手工删掉合计序列」模拟脱节。
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });
    db.run(`DELETE FROM market_series WHERE series_id = 'SEC_BUYER_FCF_TTM'`);

    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    expect(r.fetched).toEqual([]); // 一家都没抓
    expect(r.seriesWritten).toBeGreaterThan(0); // 但派生量重建了
    expect(getMarketSeries(db, 'SEC_BUYER_FCF_TTM')).toEqual([{ date: '2026-01-25', value: 30_000 }]);
    db.close();
  });

  test('单家抓取失败只记 failed,不中断整轮', async () => {
    const db = freshDb();
    const boom = {
      latestFiling: async (cik: string) => {
        if (cik === NVDA_CIK) throw new Error('network down');
        return filingOf('2026-02-25');
      },
      companyFacts: async (cik: string) => (cik === MSFT_CIK ? MSFT_FACTS : NVDA_FACTS),
      filingInstance: noInstance,
    };

    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: boom });
    // 夹具里没有融资科目 → 买方 MSFT 另报一条「没有融资行」(见下一个用例),这里只看抓取失败
    expect(r.failed.filter((f) => !NO_FIN.test(f))).toEqual(['NVDA: network down']);
    expect(r.fetched).toEqual(['MSFT']); // 后一家照常跑完
    db.close();
  });

  test('买方库里一行融资科目都没有 → 报出来(被排除出融资合计线不能静默)', async () => {
    const db = freshDb();
    const r = await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    expect(r.failed.filter((f) => NO_FIN.test(f))).toEqual([expect.stringMatching(/^MSFT: 库里没有融资科目行/)]);
    db.close();
  });

  test('--force 无视 filed 比对', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...BOTH, fetcher: stubFetcher('2026-02-25') });

    const r = await updateSecFundamentals(db, { ...BOTH, force: true, fetcher: stubFetcher('2026-02-25') });
    expect(r.fetched).toEqual(['NVDA', 'MSFT']);
    db.close();
  });

  test('未知 ticker 抛错(名单打错字不能静默跳过)', async () => {
    const db = freshDb();
    await expect(updateSecFundamentals(db, { tickers: ['XXXX'], fetcher: stubFetcher('2026-02-25') })).rejects.toThrow(
      /unknown SEC ticker/,
    );
    db.close();
  });
  test('companyfacts 落后于 submissions → 读申报实例补上那一期', async () => {
    // 稳态下最常见的缺口(实测 META 2026Q2:10-Q 已交,companyfacts 六天后仍没这期)。
    // 实例只报本年累计现金流,减掉的上一季在 companyfacts 里 —— 故必须合并后再算。
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    // 远端出了 2026-05-20 的新申报,但 companyfacts 还是旧的那四期。
    const instance = [
      '<xbrl xmlns="http://www.xbrl.org/2003/instance">',
      '<unit id="u1"><measure>iso4217:USD</measure></unit>',
      '<context id="c1"><period><startDate>2026-01-26</startDate><endDate>2026-04-26</endDate></period></context>',
      '<context id="c2"><entity><segment><xbrldi:explicitMember dimension="d">m</xbrldi:explicitMember></segment></entity>' +
        '<period><startDate>2026-01-26</startDate><endDate>2026-04-26</endDate></period></context>',
      '<us-gaap:NetCashProvidedByUsedInOperatingActivities contextRef="c1" unitRef="u1">25000000000</us-gaap:NetCashProvidedByUsedInOperatingActivities>',
      '<us-gaap:PaymentsToAcquirePropertyPlantAndEquipment contextRef="c1" unitRef="u1">3000000000</us-gaap:PaymentsToAcquirePropertyPlantAndEquipment>',
      // 带维度的那条值不同,漏掉过滤会串口径。
      '<us-gaap:PaymentsToAcquirePropertyPlantAndEquipment contextRef="c2" unitRef="u1">999000000</us-gaap:PaymentsToAcquirePropertyPlantAndEquipment>',
      '</xbrl>',
    ].join('');

    const r = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => NVDA_FACTS,
        filingInstance: async () => instance,
      },
    });

    expect(r.fetched).toEqual(['NVDA']);
    expect(r.fallback).toEqual(['NVDA(10-Q 2026-05-20)']);
    const q = getSecFundamentals(db, 'NVDA').filter((x) => x.periodEnd === '2026-04-26');
    expect(q.find((x) => x.concept === 'ocf')?.value).toBe(25e9);
    expect(q.find((x) => x.concept === 'capex')?.value).toBe(3e9); // 不是 999e6
    expect(q[0]?.filed).toBe('2026-05-20'); // 溯源列指向那份申报,不是 companyfacts
  });

  test('兜底也拿不到 → 主症状(companyfacts 落后)仍要报,不被兜底的错盖掉', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    const r = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => NVDA_FACTS,
        filingInstance: async () => {
          throw new Error('目录里没有 _htm.xml 实例');
        },
      },
    });

    expect(r.failed.some((f) => /申报实例读取失败/.test(f))).toBe(true);
    expect(r.failed.some((f) => /companyfacts 与申报实例都没贡献新一期的行/.test(f))).toBe(true);
    expect(r.fetched).toEqual([]);
  });
  test('capex 口径:AMZN 的 productive_assets 是已声明状态 → 不报;买方换档 → 报', async () => {
    // 不可比本身永远存在(AMZN 2017 后没有纯 PP&E tag 可选),报成 failed 就是永久黄灯。
    const withCapexTag = (tag: string): CompanyFacts => ({
      facts: {
        'us-gaap': {
          Revenues: ytd([25e9, 50e9, 75e9, 100e9]),
          CostOfRevenue: ytd([10e9, 20e9, 30e9, 40e9]),
          NetCashProvidedByUsedInOperatingActivities: ytd(cumulative(50e9)),
          [tag]: ytd(cumulative(20e9)),
        },
      },
    });
    const fetcherFor = (tag: string) => ({
      latestFiling: async () => filingOf('2026-02-25'),
      companyFacts: async () => withCapexTag(tag),
      filingInstance: noInstance,
    });
    const scopeProblems = (r: { failed: string[] }) => r.failed.filter((f) => /capex 口径/.test(f));

    // AMZN 用 productive_assets = 声明值 → 静默(而它与 MSFT 的 ppe 确实不可比,照样不报)。
    const db = freshDb();
    const ok = await updateSecFundamentals(db, {
      tickers: ['AMZN', 'MSFT'],
      activeTickers: ['AMZN', 'MSFT'],
      fetcher: {
        latestFiling: async () => filingOf('2026-02-25'),
        companyFacts: async (cik: string) =>
          withCapexTag(
            cik === MSFT_CIK ? 'PaymentsToAcquirePropertyPlantAndEquipment' : 'PaymentsToAcquireProductiveAssets',
          ),
        filingInstance: noInstance,
      },
    });
    expect(scopeProblems(ok)).toEqual([]);
    db.close();

    // MSFT 声明是 ppe,却命中 productive_assets → 换档,必须报。
    const db2 = freshDb();
    const flipped = await updateSecFundamentals(db2, {
      tickers: ['MSFT'],
      activeTickers: ['MSFT'],
      fetcher: fetcherFor('PaymentsToAcquireProductiveAssets'),
    });
    expect(scopeProblems(flipped)[0]).toMatch(/MSFT: capex 口径从声明的 ppe 变成 productive_assets/);
    db2.close();
  });

  test('融资租赁漏计:超声明档才报,跨财年不相除,卖方不查', async () => {
    // 走融资租赁取得的产能不进 ocf−capex(取得非现金、本金走筹资),会把买方合计线的零轴垫高。
    // MSFT 两个财年内从 1~2% 跳到 21% —— 所以守的是**跳变**,不是「大家不一致」(同 capex 口径那条)。
    const BASE = {
      Revenues: ytd([25e9, 50e9, 75e9, 100e9]),
      CostOfRevenue: ytd([10e9, 20e9, 30e9, 40e9]),
      NetCashProvidedByUsedInOperatingActivities: ytd(cumulative(50e9)),
      PaymentsToAcquirePropertyPlantAndEquipment: ytd(cumulative(20e9)), // capex 全年 20e9
    };
    // ytd() 的 FY 那一期是 2025-01-27~2026-01-25;租赁按财年单行报(实测各家都只有年频或年+季混合)。
    const leaseOf = (val: number, start = '2025-01-27', end = '2026-01-25') => ({
      units: { USD: [{ start, end, val, accn: 'L', form: '10-K' as const, filed: '2026-02-25' }] },
    });
    const fetcherWith = (lease: ReturnType<typeof leaseOf>) => ({
      latestFiling: async () => filingOf('2026-02-25'),
      companyFacts: async (): Promise<CompanyFacts> => ({
        facts: { 'us-gaap': { ...BASE, RightOfUseAssetObtainedInExchangeForFinanceLeaseLiability: lease } },
      }),
      filingInstance: noInstance,
    });
    const leaseProblems = async (tickers: string[], lease: ReturnType<typeof leaseOf>) => {
      const db = freshDb();
      const r = await updateSecFundamentals(db, { tickers, activeTickers: tickers, fetcher: fetcherWith(lease) });
      db.close();
      return r.failed.filter((f) => /融资租赁新增 ROU/.test(f));
    };

    // 8e9 / 20e9 = 40% > MSFT 声明的 30% → 报
    expect((await leaseProblems(['MSFT'], leaseOf(8e9)))[0]).toMatch(
      /MSFT: 融资租赁新增 ROU 占该财年现金 capex 40%\(财年止 2026-01-25\),超过声明的 30%/,
    );

    // 2e9 = 10%,在声明档内 → 不报。常驻黄灯会把真信号淹掉(同 CAPEX_SCOPE_EXPECTED 的理由)。
    expect(await leaseProblems(['MSFT'], leaseOf(2e9))).toEqual([]);

    // 租赁那个财年(止 2025-01-25)capex 没有对应财年 → 不猜、不拿两个不同期末的数相除。
    expect(await leaseProblems(['MSFT'], leaseOf(8e9, '2024-01-27', '2025-01-25'))).toEqual([]);

    // 卖方压根不查:它的租赁不影响买方合计线的零轴。
    expect(await leaseProblems(['NVDA'], leaseOf(8e9))).toEqual([]);
  });
});

describe('advanced 判据:期末推进 vs 只重述旧期', () => {
  /** 同一批期间,但换成新的 accn/filed —— 模拟「新申报只重述了旧期,没带来新一季」。 */
  const restated = (filed: string) => ({
    units: {
      USD: [
        { start: '2025-01-27', end: '2025-04-27', val: 25e9, accn: `accn-${filed}`, form: '10-Q', filed },
        { start: '2025-01-27', end: '2025-07-27', val: 50e9, accn: `accn-${filed}`, form: '10-Q', filed },
        { start: '2025-01-27', end: '2025-10-26', val: 75e9, accn: `accn-${filed}`, form: '10-Q', filed },
        { start: '2025-01-27', end: '2026-01-25', val: 100e9, accn: `accn-${filed}`, form: '10-Q', filed },
      ],
    },
  });

  const restatedFacts = (filed: string): CompanyFacts => ({
    facts: {
      'us-gaap': {
        Revenues: restated(filed),
        CostOfRevenue: restated(filed),
        NetCashProvidedByUsedInOperatingActivities: restated(filed),
        PaymentsToAcquirePropertyPlantAndEquipment: restated(filed),
      },
    },
  });

  /**
   * 回归:判据曾用 MAX(filed),后来用 accn —— 两者**都会被比较期带偏**。一份 10-Q 在
   * companyfacts 里同时贡献本季与去年同季,后者也带着新的 filed/accn 落库,于是新一季即使
   * 被期间长度或差分规则挡住,判据照样为真 → 兜底不跑、假绿灯。
   */
  test('新申报只重述旧期、没带来新期末 → 必须报(不能算 advanced)', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });
    // 模拟 v4→v5 迁移后的旧库:有历史数据,但 processed_filed 还是 NULL。
    // 这一步是关键 —— 若 job 不在拉取**之前**就地播种,下面的守卫会只复发一轮。
    db.run(`UPDATE sec_watermark SET processed_filed = NULL WHERE ticker = 'NVDA'`);

    const r = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => restatedFacts('2026-05-20'),
        filingInstance: async () => EMPTY_INSTANCE,
      },
    });

    expect(r.failed.some((f) => /NVDA: companyfacts 与申报实例都没贡献新一期的行/.test(f))).toBe(true);
    expect(r.fetched).toEqual([]);

    // **守卫必须每轮复发**。回归:skip 判据一旦 OR 进 sec_fundamentals 的 MAX(filed),
    // 上一轮那些**比较期**行已带着新 filed 落库 → 水位追平远端 → 这一轮直接 skip、
    // failed 变空、job 转绿,而库里最新一期永远停在旧的那一季且再没人提 —— 正是要防的假绿灯。
    let pulled = 0;
    const again = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => {
          pulled += 1;
          return restatedFacts('2026-05-20');
        },
        filingInstance: async () => EMPTY_INSTANCE,
      },
    });

    expect(again.skipped).toEqual([]);
    expect(pulled).toBe(1);
    expect(again.failed.some((f) => /NVDA: companyfacts 与申报实例都没贡献新一期的行/.test(f))).toBe(true);
    db.close();
  });

  /** 修订件合法地只重述旧期、不带来新期末,期末判据对它不成立 → 退回「这份申报有没有贡献行」。 */
  test('10-Q/A 只重述旧期 → 不报(期末判据对修订件不成立)', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    const r = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => ({ filed: '2026-05-20', form: '10-Q/A', accn: 'accn-2026-05-20' }),
        companyFacts: async () => restatedFacts('2026-05-20'),
        filingInstance: noInstance, // 兜底不该被触发
      },
    });

    expect(r.failed).toEqual([]);
    expect(r.fetched).toEqual(['NVDA']);
    db.close();
  });

  /**
   * 回归:存在**不带财务 XBRL 的修订件**(只补 Part III / 重发附件的 10-K/A)。它一行都不落
   * 是合法形态,但 latestFiling 按 filed 最大会选中它 —— 若把「没贡献行」判成失败,就是
   * 常驻黄灯 + 天天重拉几 MB companyfacts,要等下一份 10-Q 才自愈。
   */
  test('修订件不带财务 XBRL(一行都没贡献)→ 不报失败,且下一轮不再重拉', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    // companyfacts 里没有这份 /A 的任何事实,期末也没往前走。
    const amendment = {
      latestFiling: async () => ({ filed: '2026-03-10', form: '10-K/A', accn: 'accn-2026-03-10' }),
      companyFacts: async () => NVDA_FACTS,
      filingInstance: noInstance, // 兜底不该被触发
    };
    const r = await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: amendment });
    expect(r.failed).toEqual([]);

    // 关键:水位要靠 processed_filed 前进 —— 靠 sec_fundamentals 的 MAX(filed)(仍停在 02-25)
    // 永远追不上 03-10,下一轮会再拉一次几 MB。
    let pulled = 0;
    const next = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        ...amendment,
        companyFacts: async () => {
          pulled += 1;
          return NVDA_FACTS;
        },
      },
    });

    expect(next.skipped).toEqual(['NVDA']);
    expect(pulled).toBe(0);
    db.close();
  });
});

describe('--force 与水位', () => {
  /**
   * 回归:force 曾经连 submissions 都不打,于是 force 成功吃进新一季后 processed_filed 不前进。
   * 此后每一轮普通运行:不 skip → 拉几 MB → 期末已不再前进 → 判 failed。**永久红灯 + 每轮重拉**,
   * 要等下一份 10-Q(最长约三个月)。而文档里恰恰写着「想立刻验就 --force 单跑那一家」。
   */
  test('force 吃进新一季后,后续普通轮次应正常 skip(不是永久 failed)', async () => {
    const db = freshDb();
    await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });

    // 远端出了新一季,用户直接 --force 单跑核对。
    const nextQuarter: CompanyFacts = {
      facts: {
        'us-gaap': {
          Revenues: nextQ(125e9),
          CostOfRevenue: nextQ(50e9),
          NetCashProvidedByUsedInOperatingActivities: nextQ(100e9),
          PaymentsToAcquirePropertyPlantAndEquipment: nextQ(5e9),
        },
      },
    };
    const forced = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      force: true,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => nextQuarter,
        filingInstance: noInstance,
      },
    });
    expect(forced.fetched).toEqual(['NVDA']);

    let pulled = 0;
    const after = await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: {
        latestFiling: async () => filingOf('2026-05-20'),
        companyFacts: async () => {
          pulled += 1;
          return nextQuarter;
        },
        filingInstance: noInstance,
      },
    });

    expect(after.skipped).toEqual(['NVDA']);
    expect(after.failed).toEqual([]);
    expect(pulled).toBe(0);
    db.close();
  });
});

/**
 * 回归:v5 迁移只加列不回填,旧库里 processed_filed 全是 NULL。若播种逻辑塞在 `if (!opts.force)` 里,
 * 文档推荐的「--force 单跑那一家」就会把一份**已处理过的**申报判成 failed(还白走一遍实例兜底)。
 */
test('processed_filed 为 NULL 的旧库上 --force 重跑已处理的申报 → 不算失败', async () => {
  const db = freshDb();
  await updateSecFundamentals(db, { ...SELLER_ONLY, fetcher: stubFetcher('2026-02-25') });
  db.run(`UPDATE sec_watermark SET processed_filed = NULL WHERE ticker = 'NVDA'`);

  const r = await updateSecFundamentals(db, { ...SELLER_ONLY, force: true, fetcher: stubFetcher('2026-02-25') });

  expect(r.failed).toEqual([]);
  expect(r.fetched).toEqual(['NVDA']); // noInstance 会抛 —— 兜底根本不该被触发
  db.close();
});

// 分部科目(GOOGL 的 Cloud 收入)只能从申报实例抽,而实例解析是**整条链上最容易静默断掉**的一环:
// 成员改名 / 维度轴变了 / 命名空间前缀变体,任何一种都只让正则失配、抽出 0 行。此时合并科目照常
// 推进水位,job 会绿灯收工、面板悄悄少一格。这条锁住「必须变黄」。
describe('分部科目缺失必须报警(不能靠合并科目把水位推过去)', () => {
  const GOOGL_CIK = '1652044';
  const GOOGL = { tickers: ['GOOGL'], activeTickers: ['GOOGL'] };

  // 计数写在**外面**:断言写进 mock 里的话,mock 压根没被调用时它一行都不跑,
  // 而外层「failed 里有 cloudRev」在「根本没读实例」的情况下照样成立(告警来自完整性守卫)。
  const googlFetcher = (instance: string, seen: string[]) => ({
    latestFiling: async () => filingOf('2026-02-25'),
    companyFacts: async () => facts(50e9, 20e9),
    filingInstance: async (cik: string) => {
      seen.push(cik);
      return instance;
    },
  });

  test('每份新申报都真去读实例 —— companyfacts 没落后也要读(分部数它永远没有)', async () => {
    const db = freshDb();
    const seen: string[] = [];
    await updateSecFundamentals(db, { ...GOOGL, fetcher: googlFetcher(EMPTY_INSTANCE, seen) });

    expect(seen).toEqual([GOOGL_CIK]);
    db.close();
  });

  test('实例里抽不出 cloudRev → failed 里点名,不是绿灯', async () => {
    const db = freshDb();
    const r = await updateSecFundamentals(db, { ...GOOGL, fetcher: googlFetcher(EMPTY_INSTANCE, []) });

    expect(r.failed.some((f) => /cloudRev/.test(f))).toBe(true);
    // 四个合并科目照常落库 —— 报警针对的是缺的那一档,不是整轮作废。
    expect(getSecFundamentals(db, 'GOOGL').some((x) => x.concept === 'capex')).toBe(true);
    db.close();
  });

  // 没有分部配置的公司行为必须不变:只在 companyfacts 落后时才读实例。
  test('没有分部配置的公司照旧零实例请求', async () => {
    const db = freshDb();
    const seen: string[] = [];
    await updateSecFundamentals(db, {
      ...SELLER_ONLY,
      fetcher: { ...googlFetcher(EMPTY_INSTANCE, seen), companyFacts: async () => NVDA_FACTS },
    });

    expect(seen).toEqual([]);
    db.close();
  });
});

// 旧代码里实例只在「companyfacts 落后」时读,读失败 ⇒ advanced() 必为 false ⇒ 水位不动 ⇒
// 下一轮自动重试。分部这条路每份新申报都读,companyfacts 没落后时 advanced() 早就为真 ——
// 一次 SEC 429 就会把水位推过去,那一季的分部数日常 job 再也不读第二次。
describe('分部公司:实例读取失败不推进水位(下一轮要能自愈)', () => {
  const GOOGL = { tickers: ['GOOGL'], activeTickers: ['GOOGL'] };

  // 实例里那条分部单季必须落在**该轮最新一期**上,否则守卫 ① 会如实报「最新一期缺 cloudRev」——
  // 那是它该做的事,但会盖掉这条测试真正要验的水位行为。
  const flaky = (filed: string, body: CompanyFacts, cloudEnd: [string, string], fail: boolean) => ({
    latestFiling: async () => filingOf(filed),
    companyFacts: async () => body,
    filingInstance: async () => {
      if (fail) throw new Error('SEC 429');
      return cloudInstance(...cloudEnd);
    },
  });

  const Q4: [string, string] = ['2025-10-27', '2026-01-25'];
  const Q1: [string, string] = ['2026-01-26', '2026-04-26'];

  // 新一季**真的吃进来了**(合并科目推进了期末)时,advanced() 为真 —— 这正是旧代码
  // 「读失败必然不推进水位」那个前提失效的场景,也是本条守卫唯一起作用的地方。
  const NEXT_Q: CompanyFacts = {
    facts: {
      'us-gaap': {
        Revenues: nextQ(100e9),
        CostOfRevenue: nextQ(40e9),
        NetCashProvidedByUsedInOperatingActivities: nextQ(50e9),
        PaymentsToAcquirePropertyPlantAndEquipment: nextQ(20e9),
      },
    },
  };

  test('新一季吃进来了但实例读挂 → 不推进水位,下一轮重来并补上 cloudRev', async () => {
    const db = freshDb();

    // 先跑通一轮,把 processed_filed 种上(稳态形态;空库首轮的上限见 job 里的 ponytail 注释)。
    await updateSecFundamentals(db, { ...GOOGL, fetcher: flaky('2026-02-25', facts(50e9, 20e9), Q4, false) });
    db.run(`DELETE FROM sec_fundamentals WHERE ticker='GOOGL' AND concept='cloudRev'`);

    const broke = await updateSecFundamentals(db, { ...GOOGL, fetcher: flaky('2026-05-20', NEXT_Q, Q1, true) });
    expect(broke.failed.some((f) => /申报实例读取失败/.test(f))).toBe(true);
    expect(getSecFundamentals(db, 'GOOGL').some((r) => r.concept === 'cloudRev')).toBe(false);

    // 关键:水位没被推过去 → 这一轮**不是 skip**,分部数补上了。
    const retry = await updateSecFundamentals(db, { ...GOOGL, fetcher: flaky('2026-05-20', NEXT_Q, Q1, false) });
    expect(retry.skipped).toEqual([]);
    expect(getSecFundamentals(db, 'GOOGL').some((r) => r.concept === 'cloudRev')).toBe(true);

    // ⚠️ 重试轮**必须真的把水位推过去**,否则就从「一个洞」换成了「永久红灯 + 每轮重拉几 MB」。
    // 这里最容易错:重试轮 advanced() 恒为 false(上一轮 companyfacts 已经把新一期落库了),
    // 拿它当通过条件的话,水位永远停在上一份,而且还会报一条指向「tag 链变了」的错诊断。
    expect(retry.failed.filter((f) => !NO_FIN.test(f))).toEqual([]); // 夹具没有融资科目,那条另有用例
    expect(retry.fetched).toEqual(['GOOGL']);

    const settled = await updateSecFundamentals(db, { ...GOOGL, fetcher: flaky('2026-05-20', NEXT_Q, Q1, false) });
    expect(settled.skipped).toEqual(['GOOGL']); // 处理完了 → 回到稳态零请求
    db.close();
  });
});
