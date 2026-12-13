import { describe, expect, test } from 'bun:test';
import {
  buildInputs,
  currentStage,
  type MonitorInputs,
  monitorHistory,
  monitorSnapshot,
  type Point,
  scoreOf,
  stageOf,
} from './industryMonitor';

const EMPTY: MonitorInputs = {
  marg: [],
  overall: [],
  orclCds: [],
  bigCds: [],
  debtCapex: [],
  nvdaGm: [],
  nvdaRev: [],
  muGm: [],
  muRev: [],
  copper: [],
  silverGold: [],
  smh: [],
};

// 工作日序列:从 start 起 n 个交易日,值由 f(i) 给
function days(start: string, n: number, f: (i: number) => number): Point[] {
  const out: Point[] = [];
  for (let t = Date.parse(start); out.length < n; t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() % 6) out.push({ date: d.toISOString().slice(0, 10), value: f(out.length) });
  }
  return out;
}
function q(pairs: [string, number][]): Point[] {
  return pairs.map(([date, value]) => ({ date, value }));
}

describe('阶段', () => {
  test('只看回报:整体 < 0 红;边际 ≥ +1 绿;其余黄', () => {
    expect(stageOf(2, 5)).toBe('green');
    expect(stageOf(0.5, 5)).toBe('yellow');
    expect(stageOf(5, -0.1)).toBe('red');
  });

  test('当前阶段从连续同色的第一季算起', () => {
    const inputs = {
      ...EMPTY,
      marg: q([
        ['2025-06-30', 4],
        ['2025-09-30', 3],
        ['2025-12-31', -2],
        ['2026-03-31', -3],
      ]),
      overall: q([
        ['2025-06-30', 6],
        ['2025-09-30', 6],
        ['2025-12-31', 5],
        ['2026-03-31', 4],
      ]),
    };
    expect(currentStage(inputs)).toEqual({ stage: 'yellow', since: '2025Q4', date: '2026-03-31' });
  });
});

describe('综合分', () => {
  test('缺的项不计分,按能算的项的满分折算成 100 分制', () => {
    const s = scoreOf([
      { key: 'marg', state: { date: '2026-01-01', value: 0, level: 1, pts: 12.5 } },
      { key: 'orclCds', state: undefined },
    ]);
    expect(s).toEqual({ total: 50, coverage: 25, missing: ['orclCds'] });
  });
});

describe('各项读数', () => {
  // 时间轴到 2026-04 中旬:季频点(推后 45 天)都还在 200 天有效期内
  const base = { ...EMPTY, smh: days('2025-06-02', 230, () => 100) };

  test('边际 ROIC − WACC:+5pp 0 分、−5pp 满分 25;−1~+1 黄', () => {
    const snap = monitorSnapshot({ ...base, marg: q([['2026-06-30', 0]]) })!;
    const r = snap.readings.find((x) => x.key === 'marg')!;
    expect(r.state?.pts).toBeCloseTo(12.5);
    expect(r.state?.level).toBe(1);
    expect(r.periodDate).toBe('2026-06-30');
  });

  test('毛利率:一次性计提只拉低一季 → 黄、计满分,亮不了红(H20 那季的形状)', () => {
    // 74.5 → 73.0 → 60.5:连续 2 季下降、低 14.5pp,但上一季只低 1.5pp
    const gm = q([
      ['2025-03-31', 74.5],
      ['2025-06-30', 73],
      ['2025-09-30', 60.5],
    ]);
    const r = monitorSnapshot({ ...base, nvdaGm: gm })!.readings.find((x) => x.key === 'nvdaGm')!;
    expect(r.state?.value).toBeCloseTo(14);
    expect(r.state?.level).toBe(1);
    expect(r.state?.pts).toBe(4);
  });

  test('毛利率:连续 2 季都比近 4 季高点低 ≥ 8pp → 红', () => {
    const gm = q([
      ['2025-03-31', 75],
      ['2025-06-30', 66],
      ['2025-09-30', 67],
    ]);
    const r = monitorSnapshot({ ...base, nvdaGm: gm })!.readings.find((x) => x.key === 'nvdaGm')!;
    expect(r.state?.value).toBe(8);
    expect(r.state?.level).toBe(2);
  });

  test('营收同比:连续 2 季回落黄(一半分),< 0 红(满分)', () => {
    const rev = q([
      ['2025-06-30', 50],
      ['2025-09-30', 40],
      ['2025-12-31', 30],
    ]);
    const yellow = monitorSnapshot({ ...base, nvdaRev: rev })!.readings.find((x) => x.key === 'nvdaRev')!;
    expect([yellow.state?.level, yellow.state?.pts]).toEqual([1, 2]);
    const red = monitorSnapshot({ ...base, nvdaRev: q([['2025-12-31', -1]]) })!.readings.find(
      (x) => x.key === 'nvdaRev',
    )!;
    expect([red.state?.level, red.state?.pts]).toEqual([2, 4]);
  });

  test('市场定价:跌破 125 日均线要连续 3 天才算;跌破且均线拐头向下红', () => {
    // 前 140 天上涨,之后跌两天 → 还不算跌破;跌满 3 天 → 跌破(均线仍在升 → 黄)
    const up = (i: number) => 100 + i;
    const two = days('2026-01-01', 142, (i) => (i < 140 ? up(i) : 150));
    const r2 = monitorSnapshot({ ...EMPTY, smh: two })!.readings.find((x) => x.key === 'smh')!;
    expect(r2.state?.level).toBe(0);
    const three = days('2026-01-01', 143, (i) => (i < 140 ? up(i) : 150));
    const r3 = monitorSnapshot({ ...EMPTY, smh: three })!.readings.find((x) => x.key === 'smh')!;
    expect(r3.state?.level).toBe(1);
    expect(r3.state!.pts).toBeGreaterThan(0);
    // 长期下跌:均线也在往下 → 红
    const down = days('2026-01-01', 200, (i) => 300 - i);
    expect(monitorSnapshot({ ...EMPTY, smh: down })!.readings.find((x) => x.key === 'smh')!.state?.level).toBe(2);
  });

  test('日频分数取最近 3 天中位数:单日尖刺不计分,变坏变好对称', () => {
    const smh = days('2026-06-01', 10, () => 100);
    const spike = days('2026-06-01', 10, (i) => (i === 9 ? 400 : 100)); // 只有最后一天 400
    const r = monitorSnapshot({ ...EMPTY, smh, orclCds: spike })!.readings.find((x) => x.key === 'orclCds')!;
    expect(r.state?.value).toBe(400);
    expect(r.state?.pts).toBe(0);
    // 反过来:高位单日回落也不减分
    const dip = days('2026-06-01', 10, (i) => (i === 9 ? 100 : 400));
    expect(
      monitorSnapshot({ ...EMPTY, smh, orclCds: dip })!.readings.find((x) => x.key === 'orclCds')!.state?.pts,
    ).toBe(10);
  });

  test('CDS:颜色换档要连续 3 天,分数按 3 天中位数', () => {
    const cds = days('2026-06-01', 10, (i) => (i < 8 ? 120 : 350)); // 最后两天才过 300
    const r = monitorSnapshot({ ...EMPTY, smh: days('2026-06-01', 10, () => 100), orclCds: cds })!.readings.find(
      (x) => x.key === 'orclCds',
    )!;
    expect(r.state?.level).toBe(0);
    expect(r.state?.pts).toBeCloseTo(((350 - 100) / 300) * 10);
  });
});

describe('历史', () => {
  test('季频读数推后 45 天才生效(财报季末后 3~6 周才发)', () => {
    const inputs = {
      ...EMPTY,
      smh: days('2025-06-02', 260, () => 100), // 均线要先攒够 125 天
      marg: q([['2026-03-31', -5]]),
      overall: q([['2026-03-31', 5]]),
    };
    const h = monitorHistory(inputs);
    const firstYellow = h.stage.yellow.find((p) => p.value === 1)?.date;
    expect(firstYellow).toBe('2026-05-15');
    // 推后之前没有回报读数:只有市场定价那 10 分可算
    expect(h.coverage.find((p) => p.date === '2026-05-14')?.value).toBe(3);
  });

  test('buildInputs:净债务融资 ÷ 五家 capex 按日历季度对齐(ORCL 财季 8 月底也归 Q3)', () => {
    const fund = (d: string, v: number) => [{ date: d, value: v }];
    const inp = buildInputs({
      'fund:buyerDebtFinancing': fund('2026-09-30', 30),
      'fund:MSFT:capex': fund('2026-09-30', 20),
      'fund:GOOGL:capex': fund('2026-09-30', 20),
      'fund:AMZN:capex': fund('2026-09-30', 20),
      'fund:META:capex': fund('2026-09-30', 20),
      'fund:ORCL:capex': fund('2026-08-31', 20),
    });
    expect(inp.debtCapex).toEqual([{ date: '2026-09-30', value: 30 }]);
  });
});
