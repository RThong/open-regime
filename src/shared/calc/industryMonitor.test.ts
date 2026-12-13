// 产业监控 v4 规格 §8 的必测项(数值来自 Codex 设计审查的反例)
import { describe, expect, test } from 'bun:test';
import { quarterEnd } from './calQuarter';
import {
  bondBizDaysAfter,
  capexPoints,
  cdsAt,
  cdsEvents,
  confirmStep,
  dependenceFactor,
  evaluateQuarters,
  externalDependence,
  type FundRow,
  fcfYoyScore,
  type ItemKey,
  marginalWeight,
  meanEvents,
  riskRatio,
  scoreOf,
  shiftQ,
} from './industryMonitor';

// 回报项以外的项:满分合计 70,得分合计 30
const OTHERS_70_30: Partial<Record<ItemKey, number>> = {
  capexOcf: 10,
  fcfYoy: 5,
  orclCds: 5,
  bigCds: 2,
  nvdaGm: 2,
  nvdaRev: 2,
  muGm: 1,
  muRev: 1,
  copper: 1,
  silverGold: 0.5,
  smh: 0.5,
};

describe('§8.1–8.2 单调性:借钱增加或 capex 增加(OCF 不变)总分不降', () => {
  test('A:其他项 30 / 70、r = 0,e 从 0 升到 ≥ 30% → 总分不降(v3 会从 39.47 降到 30)', () => {
    const total = (e: number) => scoreOf({ ...OTHERS_70_30, return: 30 * dependenceFactor(e, e)! * 0 }).total;
    expect(total(0)).toBeCloseTo(30);
    expect(total(0.3)).toBeGreaterThanOrEqual(total(0));
    expect(total(0.6)).toBeGreaterThanOrEqual(total(0.3));
  });

  test('B:OCF 100、净融资 50,capex 100 → 200(FCF 0 → −100),r = 1 → 总分不降(v3 会从 60 降到 58.33)', () => {
    const total = (capex: number) => {
      const e = externalDependence({ capex, ocf: 100, debtFin: 50 })!;
      return scoreOf({
        ...OTHERS_70_30,
        capexOcf: capexPoints(capex / 100),
        fcfYoy: fcfYoyScore(100 - capex, 20)!.pts,
        return: 30 * dependenceFactor(e, e)! * 1,
      }).total;
    };
    expect(total(200)).toBeGreaterThanOrEqual(total(100));
  });

  test('e 以 OCF 为分母:capex 增加、净融资不变时 e 不降', () => {
    const e1 = externalDependence({ capex: 100, ocf: 100, debtFin: 50 })!;
    const e2 = externalDependence({ capex: 200, ocf: 100, debtFin: 50 })!;
    expect(e2).toBeGreaterThanOrEqual(e1);
  });

  test('回报项分母固定 30:d 只乘在得分上(回报很好时 d 从 0.2 升到 1,总分不降)', () => {
    const r = riskRatio(10, 10, 1); // 整体与边际都远高于 WACC → r = 0
    const total = (e: number) => scoreOf({ ...OTHERS_70_30, return: 30 * dependenceFactor(e, e)! * r }).total;
    expect(total(0.5)).toBeGreaterThanOrEqual(total(0));
    expect(scoreOf({ ...OTHERS_70_30, return: 0 }).coverage).toBeCloseTo(100);
  });
});

describe('§8.3 边际参与度连续', () => {
  test('上年 IC 100、ΔNOPAT −1,ΔIC 1.01 → 0.99 → 2.0 → 3.0:回报得分平滑变化,无断崖', () => {
    const score = (dIc: number) => {
      const { wm } = marginalWeight(100 + dIc, 100);
      const margSpread = (-1 / dIc) * 100 - 5; // 边际 ROIC − WACC(5%)
      return 30 * riskRatio(4, margSpread, wm);
    };
    const [a, b, c, d] = [1.01, 0.99, 2.0, 3.0].map(score);
    expect(Math.abs(a - b)).toBeLessThan(0.1); // 跨 1% 不跳
    expect(c).toBeGreaterThan(a); // 参与度升高,边际风险(满 1)占比加大
    expect(d).toBeGreaterThanOrEqual(c);
    expect(marginalWeight(102, 100).wm).toBeCloseTo(0.5);
  });

  test('上年 IC ≤ 0 或增量 ≤ 0 → 参与度 0(分母不适用);缺数 → 0(源数据缺失)', () => {
    expect(marginalWeight(90, 100)).toEqual({ wm: 0, reason: '分母不适用' });
    expect(marginalWeight(10, -5)).toEqual({ wm: 0, reason: '分母不适用' });
    expect(marginalWeight(undefined, 100)).toEqual({ wm: 0, reason: '源数据缺失' });
  });

  test('0 < 增速 ≤ 1%:参与度 0,原因「投入资本增速 ≤ 1%」(数据是齐的,不能标源数据缺失);1%~3% 部分参与带出增速', () => {
    expect(marginalWeight(100.5, 100)).toMatchObject({ wm: 0, reason: '投入资本增速 ≤ 1%' });
    const part = marginalWeight(101.8, 100);
    expect(part.wm).toBeCloseTo(0.4);
    expect(part.g).toBeCloseTo(0.018);
    expect(part.reason).toBeUndefined();

    // 走完整个逐季计算:原因落在季读数上,边际差照样算出来显示(只是不进 r)
    const fund: FundRow[] = [
      { q: '2025Q1', availableAt: '2025-05-01', capex: 50, ocf: 100, debtFin: 0, nopat: 10, ic: 100, wacc: 8 },
      { q: '2026Q1', availableAt: '2026-05-01', capex: 50, ocf: 100, debtFin: 0, nopat: 10.2, ic: 100.5, wacc: 8 },
    ];
    const last = evaluateQuarters(fund).at(-1)!;
    expect(last.wm).toBe(0);
    expect(last.wmReason).toBe('投入资本增速 ≤ 1%');
    expect(last.margSpread).toBeCloseTo(40 - 8);
  });

  test('不得沿用上一季的边际值:本季参与度为 0 时边际差不出', () => {
    const fund: FundRow[] = [
      { q: '2025Q1', availableAt: '2025-05-01', capex: 50, ocf: 100, debtFin: 0, nopat: 10, ic: 100, wacc: 8 },
      { q: '2026Q1', availableAt: '2026-05-01', capex: 50, ocf: 100, debtFin: 0, nopat: 12, ic: 99, wacc: 8 },
    ];
    const last = evaluateQuarters(fund).at(-1)!;
    expect(last.margSpread).toBeUndefined();
    expect(last.wmReason).toBe('分母不适用');
  });
});

describe('§8.4 OCF ≤ 0、FCF 由负转正、去年同季缺数', () => {
  test('OCF ≤ 0 但净融资缺数:e 仍记无穷大(先判 OCF),回报项不被移出分母', () => {
    expect(externalDependence({ capex: 50, ocf: -10 })).toBe(Number.POSITIVE_INFINITY);
    expect(externalDependence({ capex: 50, ocf: 10 })).toBeUndefined();
  });

  test('OCF ≤ 0 且 capex > 0:capex ÷ OCF 满分、e 无穷大 → d = 1', () => {
    expect(capexPoints(Number.POSITIVE_INFINITY)).toBe(20);
    const e = externalDependence({ capex: 50, ocf: -10, debtFin: 0 });
    expect(e).toBe(Number.POSITIVE_INFINITY);
    expect(dependenceFactor(e, undefined)).toBe(1);
  });

  test('FCF 由负转正:0 分、正常,标「转正 / 同比不可比」;当前 ≤ 0 → 满分红', () => {
    expect(fcfYoyScore(10, -5)).toEqual({ pts: 0, level: 0, note: '转正 / 同比不可比' });
    expect(fcfYoyScore(-1, 50)).toMatchObject({ pts: 10, level: 2 });
    expect(fcfYoyScore(50, 100)).toMatchObject({ pts: 10, level: 2, yoy: -0.5 });
  });

  test('去年同季缺数 → 该项缺数', () => {
    expect(fcfYoyScore(10, undefined)).toBeUndefined();
  });
});

describe('§8.5 CDS 事件驱动', () => {
  // 周二 100、周四 100、周五 400,之后无报价
  const quotes = [
    { date: '2026-06-02', value: 100 },
    { date: '2026-06-04', value: 100 },
    { date: '2026-06-05', value: 400 },
  ];
  const ev = cdsEvents(quotes, 150, 300);
  const at = (d: string) => cdsAt(ev, d, 100, 400, 10);

  test('平滑值始终 100(不得在下周一变 250、之后变 400);沿用 5 个美债营业日到下周五,之后缺数', () => {
    expect(ev.at(-1)?.smooth).toBe(100);
    expect(at('2026-06-08')?.value).toBe(100);
    expect(at('2026-06-10')?.value).toBe(100);
    expect(at('2026-06-12')?.value).toBe(100);
    expect(at('2026-06-15')).toBeUndefined();
  });

  test('沿用按美债营业日数:圣诞休市不占名额(12-22 的报价沿用到 12-30)', () => {
    expect(bondBizDaysAfter('2025-12-22', '2025-12-30')).toBe(5);
    const xmas = cdsEvents([{ date: '2025-12-22', value: 200 }], 150, 300);
    expect(cdsAt(xmas, '2025-12-30', 100, 400, 10)?.value).toBe(200);
    expect(cdsAt(xmas, '2025-12-31', 100, 400, 10)).toBeUndefined();
  });

  test('四家均值:任一成分有新报价 = 一次事件,≥ 3 家才出值;颜色确认数事件次数', () => {
    const comps = [
      [
        { date: '2026-06-01', value: 200 },
        { date: '2026-06-05', value: 200 },
      ],
      [{ date: '2026-06-02', value: 200 }],
      [{ date: '2026-06-03', value: 200 }],
      [{ date: '2026-06-04', value: 200 }],
    ];
    const me = meanEvents(comps, 60, 100);
    // 06-03 起才有 3 家:事件 06-03、06-04 只有两次 → 仍未确认;06-05 第三次事件 → 升红
    expect(me.map((x) => x.date)).toEqual(['2026-06-03', '2026-06-04', '2026-06-05']);
    expect(me[1].level).toBe(0);
    expect(me[2].level).toBe(2);
  });
});

describe('§8.6 档位确认相对当前档位', () => {
  test('当前正常 +「黄、红、黄」→ 黄;当前红 +「黄、红、黄」→ 保持红', () => {
    expect(confirmStep(0, [1, 2, 1])).toBe(1);
    expect(confirmStep(2, [1, 2, 1])).toBe(2);
    expect(confirmStep(2, [0, 1, 0])).toBe(1);
  });
});

/** 一串季度:默认自筹(capex ÷ OCF 50%、净融资为负);special = 某季的净融资 ÷ capex;生效日 = 季末 + 45 天 */
function rows(from: string, to: string, special: Record<string, number> = {}, skip: string[] = []): FundRow[] {
  const n = Number(to.slice(0, 4)) * 4 + Number(to[5]) - (Number(from.slice(0, 4)) * 4 + Number(from[5])) + 1;
  return Array.from({ length: n }, (_, i) => shiftQ(from, i))
    .filter((q) => !skip.includes(q))
    .map((q) => ({
      q,
      availableAt: new Date(Date.parse(quarterEnd(q)) + 45 * 86_400_000).toISOString().slice(0, 10),
      capex: 100,
      ocf: 200,
      debtFin: (special[q] ?? -0.2) * 100,
    }));
}

describe('§8.7 缺季中断「连续 2 季」;预热后起点状态与从 2018 起算一致', () => {
  test('净融资 ÷ capex ≥ 10% 的两季中间缺一季 → 不算连续,不进入融资压力期', () => {
    const qs = evaluateQuarters(rows('2024Q1', '2025Q4', { '2025Q1': 0.2, '2025Q3': 0.2 }, ['2025Q2']));
    expect(qs.some((x) => x.funding === 'pressure')).toBe(false);
    expect(qs.find((x) => x.q === '2025Q2')?.debtCount).toBe(0);
  });

  test('2021 起预热与 2018 起算,到 2023Q1 的状态一致', () => {
    const special = { '2020Q3': 0.101, '2022Q4': 0.087, '2023Q1': 0.136 };
    const pick = (qs: ReturnType<typeof evaluateQuarters>) => qs.find((x) => x.q === '2023Q1')!;
    const full = pick(evaluateQuarters(rows('2018Q2', '2023Q4', special)));
    const late = pick(evaluateQuarters(rows('2021Q1', '2023Q4', special)));
    expect(late.funding).toBe(full.funding);
    expect(full.funding).toBe('self');
  });
});

describe('§8.8 资金阶段回放', () => {
  test('首次进入 2026Q1、生效 2026-04-30;2020Q3、2023Q1 单季毛刺不触发', () => {
    const r = rows('2018Q2', '2026Q3', {
      '2020Q3': 0.101,
      '2023Q1': 0.136,
      '2025Q4': 0.129,
      '2026Q1': 0.33,
      '2026Q2': 0.345,
      '2026Q3': 0.371,
    }).map((x) => (x.q === '2026Q1' ? { ...x, availableAt: '2026-04-30' } : x));
    const qs = evaluateQuarters(r);
    const first = qs.find((x) => x.funding === 'pressure');
    expect(first?.q).toBe('2026Q1');
    expect(first?.availableAt).toBe('2026-04-30');
    expect(qs.find((x) => x.q === '2018Q3')?.funding).toBe('self'); // 2018Q3 已可建立自筹状态
    expect(qs.find((x) => x.q === '2018Q2')?.funding).toBe('pending'); // 预热期内不默认自筹
  });

  test('capex ÷ OCF ≥ 100% 当季立即进入', () => {
    const r = rows('2024Q1', '2025Q2').map((x) => (x.q === '2025Q2' ? { ...x, capex: 210 } : x));
    expect(evaluateQuarters(r).at(-1)?.funding).toBe('pressure');
  });
});
