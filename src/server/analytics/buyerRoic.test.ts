import { describe, expect, test } from 'bun:test';
import {
  aggregateRoic,
  aggregateWacc,
  beta,
  calQuarter,
  extractBuyer,
  sharesByQuarter,
  type BuyerSet,
} from './buyerRoic';
import type { CompanyFacts, FactRow } from './secFundamentals';

function row(end: string, val: number, start?: string, filed = '2030-01-01'): FactRow {
  return {
    start,
    end,
    val,
    filed,
    accn: `a-${end}-${filed}`,
    form: '10-Q',
  };
}
function facts(tags: Record<string, FactRow[]>, eps: FactRow[] = []): CompanyFacts {
  return {
    facts: {
      'us-gaap': {
        ...Object.fromEntries(Object.entries(tags).map(([t, rows]) => [t, { units: { USD: rows } }])),
        EarningsPerShareDiluted: { units: { 'USD/shares': eps } },
      },
    },
  } as CompanyFacts;
}

describe('日历季度', () => {
  test('财季期末往前挪 15 天落到日历季度:ORCL 的 11 月末是 Q4、2 月末是 Q1', () => {
    expect(calQuarter('2026-11-30')).toBe('2026Q4');
    expect(calQuarter('2026-02-28')).toBe('2026Q1');
    expect(calQuarter('2026-10-03')).toBe('2026Q3'); // 13 周财季跨过季末几天
  });
});

describe('extractBuyer', () => {
  test('Q4 单季 = 全年 − 同起点 9 个月;直接的单季优先;最新申报(重述)赢', () => {
    const cf = facts({
      OperatingIncomeLoss: [
        row('2026-03-31', 10, '2026-01-01'),
        row('2026-03-31', 11, '2026-01-01', '2031-01-01'), // 重述
        row('2026-09-30', 30, '2026-01-01'),
        row('2026-12-31', 45, '2026-01-01'),
      ],
    });
    const byQ = Object.fromEntries(extractBuyer(cf, 'X').map((r) => [r.q, r.op]));
    expect(byQ['2026Q1']).toBe(11);
    expect(byQ['2026Q4']).toBe(15);
  });

  test('债务:总额 tag 优先,否则长期 + 流动(流动缺按 0)', () => {
    const cf = facts({
      LongTermDebtNoncurrent: [row('2026-03-31', 100), row('2026-06-30', 100)],
      LongTermDebtCurrent: [row('2026-03-31', 5)],
      LongTermDebt: [row('2026-06-30', 120)],
    });
    const byQ = Object.fromEntries(extractBuyer(cf, 'X').map((r) => [r.q, r.debt]));
    expect(byQ).toEqual({ '2026Q1': 105, '2026Q2': 120 });
  });
  test('债务含融资租赁的 tag(GOOGL 那几季)扣掉同期融资租赁,免得投入资本里算两遍', () => {
    const cf = facts({
      LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities: [row('2024-03-31', 13672)],
      FinanceLeaseLiability: [row('2024-03-31', 1672)],
    });
    expect(extractBuyer(cf, 'X').find((r) => r.q === '2024Q1')?.debt).toBe(12000);
  });
});

describe('sharesByQuarter', () => {
  test('净利 ÷ 稀释 EPS,首次申报早于拆股的乘上倍数', () => {
    const cf = facts(
      {
        NetIncomeLoss: [
          row('2022-03-31', 100, '2022-01-01', '2022-04-28'),
          row('2022-06-30', 100, '2022-04-01', '2022-07-29'),
        ],
      },
      [row('2022-03-31', 10, '2022-01-01', '2022-04-28'), row('2022-06-30', 0.5, '2022-04-01', '2022-07-29')],
    );
    // AMZN 2022-06-06 拆 20:Q1 首次申报在拆股前(10 股 × 20),Q2 在拆股后(已是 200 股)
    expect([...sharesByQuarter(cf, 'AMZN')]).toEqual([
      ['2022Q1', 200],
      ['2022Q2', 200],
    ]);
  });

  test('没登记的拆股 → 股数跳变即抛错,不静默算错', () => {
    const cf = facts(
      {
        NetIncomeLoss: [
          row('2022-03-31', 100, '2022-01-01', '2022-04-28'),
          row('2022-06-30', 100, '2022-04-01', '2022-07-29'),
        ],
      },
      [row('2022-03-31', 10, '2022-01-01', '2022-04-28'), row('2022-06-30', 0.5, '2022-04-01', '2022-07-29')],
    );
    expect(() => sharesByQuarter(cf, 'XYZ')).toThrow('疑似未登记的拆股');
  });
});

// 一家公司、每季读数恒定:ROIC = NOPAT ÷ 投入资本,边际 ROIC 由增量算
const quarters = ['2024Q1', '2024Q2', '2024Q3', '2024Q4', '2025Q1', '2025Q2', '2025Q3', '2025Q4'];
const ends: Record<string, string> = { Q1: '03-31', Q2: '06-30', Q3: '09-30', Q4: '12-31' };
function steady(grow: (i: number) => number): BuyerSet {
  return {
    X: quarters.map((q, i) => ({
      q,
      date: `${q.slice(0, 4)}-${ends[q.slice(4)]}`,
      rev: 100,
      op: 25 * grow(i),
      tax: 5,
      ni: 20,
      eq: 300 + 10 * i,
      oplease: 100,
      shares: 10,
    })),
  };
}

describe('aggregateRoic', () => {
  test('税率 = 税 ÷(净利 + 税);ROIC = 利润率 × 周转率', () => {
    const r = aggregateRoic(steady(() => 1));
    // 2024Q4:TTM 营业利润 100,税率 = 20 ÷(80 + 20)= 20% → NOPAT 80;投入资本 = 权益 330 + 经营租赁 100
    const at = (s: { date: string; value: number }[]) => s.find((p) => p.date === '2024-12-31')!.value;
    expect(at(r.roic)).toBeCloseTo((80 / 430) * 100);
    expect(at(r.margin)).toBeCloseTo((80 / 400) * 100);
    expect(at(r.turnover)).toBeCloseTo((400 / 430) * 100);
  });

  test('边际 ROIC = NOPAT 同比增量 ÷ 投入资本同比增量', () => {
    const r = aggregateRoic(steady(() => 1));
    // 利润不变、投入资本一年多 40 → 边际 0
    expect(r.marginal.find((p) => p.date === '2025-12-31')!.value).toBeCloseTo(0);
  });

  test('税前利润 ≤ 0 → 税率记 0,NOPAT = 营业利润(AMZN 2022 的 Rivian 营业外亏损那种)', () => {
    // 营业利润为正、净利 −20 税 −5(税前 −25):照公式会得 20%,这里记 0
    const set = steady(() => 1);
    set.X = set.X.map((r) => ({ ...r, ni: -20, tax: -5 }));
    const at = aggregateRoic(set).margin.find((p) => p.date === '2024-12-31')!.value;
    expect(at).toBeCloseTo((100 / 400) * 100);
  });

  test('没报经营租赁的季度不出点(含租赁口径从五家都开始报那季起)', () => {
    const set = steady(() => 1);
    set.X = set.X.map((r) => (r.q < '2024Q3' ? { ...r, oplease: undefined } : r));
    expect(aggregateRoic(set).roic[0].date).toBe('2024-12-31');
  });
});

describe('beta / WACC', () => {
  const weeks = Array.from({ length: 130 }, (_, i) =>
    new Date(Date.UTC(2023, 0, 6) + i * 7 * 86_400_000).toISOString().slice(0, 10),
  );
  const market = weeks.map((date, i) => ({ date, value: 100 * (1 + 0.01 * Math.sin(i)) ** i }));
  // 股票周收益恒为市场的 2 倍
  const levered = market.slice(1).reduce(
    (acc, p, i) => {
      acc.push({ date: p.date, value: acc[i].value * (1 + 2 * (p.value / market[i].value - 1)) });
      return acc;
    },
    [{ date: market[0].date, value: 50 }],
  );

  test('收益恒为市场 2 倍 → β = 2', () => {
    expect(beta(levered, market, weeks.at(-1)!)).toBeCloseTo(2, 6);
  });

  test('WACC:无债务时 = Rf + β × ERP', () => {
    const set = steady(() => 1);
    const date = '2025-06-30';
    const w = aggregateWacc(set, {
      prices: { X: levered },
      spy: market,
      rf: [{ date, value: 4 }],
      erp: [{ date: '2025-06-01', value: 5 }],
      kd: [{ date, value: 6 }],
    });
    // 投入资本里权益以外只有经营租赁 100(当债务):E = 10 股 × 价,权重按 E + D
    const p = w.find((x) => x.date === date)!;
    const price = levered.findLast((x) => x.date <= date)!.value;
    const e = 10 * price;
    const b = beta(levered, market, date)!;
    expect(p.value).toBeCloseTo((e * (4 + b * 5) + 100 * 6 * 0.8) / (e + 100));
  });
});
