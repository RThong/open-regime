import { describe, expect, test } from 'bun:test';
import type { LiqState } from './liquidityMarginal';
import {
  fedChange,
  liqChanges,
  type LiqStateInputs,
  liquidityState,
  type LiqWeek,
  repoSpike,
  verdict,
} from './liquidityState';

type Pt = { date: string; value: number };
const DAY = 86_400_000;

/** 只摆状态的一周(判定结论 / 转态不看依据数字) */
function week(date: string, p?: LiqState, g?: LiqState, rich: boolean | undefined = false): LiqWeek {
  const base = { raw: 0 as const };
  return {
    date,
    rich,
    p: p === undefined ? undefined : { ...base, state: p, chg: 0, dsp: 0, flavor: '' },
    g: g === undefined ? undefined : { ...base, state: g, nUse: 0, nOrd: 8, mean: 0, median: 0, dev: 0 },
  };
}

test('结论:一松一紧是「分化」不是平稳;缺数据不当成平;水多时分布不计入', () => {
  expect(verdict(week('a', 1, -1))).toBe('split');
  expect([
    verdict(week('a', -1, -1)),
    verdict(week('a', -1, 0)),
    verdict(week('a', 0, 0)),
    verdict(week('a', 1, 0)),
  ]).toEqual(['veryTight', 'tight', 'flat', 'loose']);
  expect([verdict(week('a', undefined, 0)), verdict(week('a', 0, undefined))]).toEqual(['unknown', 'unknown']);
  expect([verdict(week('a', 1, -1, true)), verdict(week('a', 0, undefined, true))]).toEqual(['loose', 'flat']);
  expect(verdict({ ...week('a', 0, 0), rich: undefined })).toBe('unknown');
});

test('转态:跨过缺数据的周和上一个有数的周比,并标 gap;同一周两维一起变都列出', () => {
  const weeks = [week('1', 0, 0), week('2', undefined, 0), week('3', -1, 0), week('4', 0, -1)];
  expect(liqChanges(weeks)).toEqual([
    { date: '3', dim: 'p', from: 0, to: -1, gap: true },
    { date: '4', dim: 'p', from: -1, to: 0, gap: false },
    { date: '4', dim: 'g', from: 0, to: -1, gap: false },
  ]);
  // 缺数前后一样 = 没变;开头没数不算
  expect(liqChanges([week('1', undefined, 0), week('2', 0, 0), week('3', undefined, 0), week('4', 0, 0)])).toEqual([]);
});

// 每周三一点;f 的入参是第几周
function weds(n: number, f: (i: number) => number): Pt[] {
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(Date.parse('2012-01-04') + i * 7 * DAY).toISOString().slice(0, 10),
    value: f(i),
  }));
}
function background(rrp: Pt[], fedTotal: Pt[], fedLong: Pt[] = fedTotal) {
  const flat = weds(80, () => 1);
  return liquidityState({ fedLong, fedTotal, rrp, repo: flat, sofr: flat, iorb: flat, y1: flat, y10: flat });
}

test('水量:跌破 200 转水少、回到 300 才转水多,连续 4 周才切换', () => {
  const rrp = weds(80, (i) => (i < 20 ? 500 : i < 40 ? 150 : i < 60 ? 250 : 350));
  const rows = background(
    rrp,
    weds(80, () => 5000),
  );
  expect([19, 22].map((i) => rows[i].rich)).toEqual([true, true]);
  expect([23, 45, 62, 63].map((i) => rows[i].rich)).toEqual([false, false, false, true]);
});

test('缺联储持仓:RRP 厚照样是水多,RRP 薄就无法判定(可能正在 QE)', () => {
  expect(
    background(
      weds(80, () => 500),
      [],
    ).at(-1),
  ).toMatchObject({ rich: true, fed: undefined });
  expect(
    background(
      weds(80, () => 50),
      [],
    ).at(-1)?.rich,
  ).toBeUndefined();
});

test('联储:只买短债(合计涨、长债不动)= 维持;长债涨 = QE;合计降 = 缩表', () => {
  const mode = (long: number, total: number) =>
    fedChange({ fedLong: weds(20, (i) => i * long), fedTotal: weds(20, (i) => i * total) }, '2012-05-16')?.mode;
  expect([mode(0, 20), mode(10, 12), mode(-5, -5)]).toEqual(['hold', 'qe', 'qt']);
  expect(fedChange({ fedLong: weds(13, () => 1), fedTotal: weds(13, () => 1) }, '2012-03-28')).toBeUndefined();
});

test('联储持仓:那周缺数就不判,不拿 14 周变化或旧值顶替;当周三的数要到下一周才用', () => {
  const rrp = weds(80, () => 50);
  const fed = weds(80, (i) => (i < 40 ? 5000 : 5000 + (i - 39) * 100));
  const rows = background(rrp, fed);
  // 第 40 周起 13 周变化 ≥ 100;晚一周可用 + 连续 4 周 = 第 44 周切换
  expect([43, 44].map((i) => rows[i].fed)).toEqual(['hold', 'qe']);

  const gap = background(
    rrp,
    fed.filter((_, i) => i !== 50),
  );
  expect([50, 51, 52, 64].map((i) => gap[i].fed)).toEqual(['qe', undefined, 'qe', undefined]);

  // 只来一周 QE 就停更:旧值不能逐周累计成 4 周确认
  const cut = background(rrp, fed.slice(0, 41));
  expect(cut.some((r) => r.fed === 'qe' || r.rich)).toBe(false);
  expect(cut.at(-1)?.fed).toBeUndefined();
});

// 每个工作日一点
function daily(n: number, f: (date: string) => number): Pt[] {
  return Array.from({ length: n }, (_, i) => new Date(Date.parse('2022-01-03') + i * DAY))
    .filter((d) => d.getUTCDay() % 6 !== 0)
    .map((d) => d.toISOString().slice(0, 10))
    .map((date) => ({ date, value: f(date) }));
}

test('分布:紧之后「平、松」连续两周都是未报紧,第二周就解除', () => {
  // 普通日 5bp 常态;到 05-31 高 10bp = 紧,六月上旬持平但有 1 天用回购 = 平,之后低 5bp、没用量 = 松
  const one = daily(560, () => 1);
  const sofr = daily(560, (d) => (d >= '2023-05-01' && d <= '2023-05-31' ? 1.2 : d > '2023-05-31' ? 0.9 : 1));
  const rows = liquidityState({
    fedLong: [],
    fedTotal: [],
    rrp: [],
    repo: daily(560, (d) => (d === '2023-06-08' ? 5 : 0)),
    sofr,
    iorb: one,
    y1: one,
    y10: one,
  });
  const june = rows.filter((r) => r.date >= '2023-05-31');
  const first = june.findIndex((r) => r.g?.raw === 0);
  expect(june[first - 1].g?.state).toBe(-1);
  expect([june[first].g?.state, june[first + 1].g?.state]).toEqual([-1, 0]);
});

test('一条源停更:差几天就等齐,差满一周那一维留空、另一维照判', () => {
  const one = daily(400, () => 1);
  const run = (repo: Pt[]) =>
    liquidityState({ fedLong: [], fedTotal: [], rrp: [], repo, sofr: one, iorb: one, y1: one, y10: one }).at(-1)!;
  const last = Date.parse(one.at(-1)!.date);
  const until = (days: number) => one.filter((p) => Date.parse(p.date) <= last - days * DAY);

  expect(run(until(3)).g).toBeDefined();
  const stalled = run(until(7));
  expect(last - Date.parse(stalled.date)).toBeLessThan(7 * DAY);
  expect([stalled.g, stalled.p?.state]).toEqual([undefined, 0]);
});

test('全部没数据 = 空,不抛错', () => {
  const none: LiqStateInputs = { fedLong: [], fedTotal: [], rrp: [], repo: [], sofr: [], iorb: [], y1: [], y10: [] };
  expect(liquidityState(none)).toEqual([]);
  // 页面拿最后一期日期来问;没有数据时日期是空的
  expect(fedChange(none, '')).toBeUndefined();
});

test('SRF 设立前回购用量只有零星操作日:末日很旧不算停更,分布照判', () => {
  const one = weds(80, () => 1).flatMap((p) =>
    Array.from({ length: 5 }, (_, i) => ({
      date: new Date(Date.parse(p.date) + (i - 2) * DAY).toISOString().slice(0, 10),
      value: 1,
    })),
  );
  const last = liquidityState({
    fedLong: [],
    fedTotal: [],
    rrp: [],
    repo: one.slice(0, 1),
    sofr: one,
    iorb: one,
    y1: one,
    y10: one,
  }).at(-1);
  expect(last?.g?.state).toBe(0);
});

// 实盘验收:同 liquidityMarginal.test,dev server 没开就跳过
const api = `http://localhost:${process.env.API_PORT ?? 3000}`;
async function getSeries(path: string): Promise<Record<string, Pt[]> | undefined> {
  try {
    const res = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(60_000) });
    return res.ok ? ((await res.json()) as { series: Record<string, Pt[]> }).series : undefined;
  } catch {
    return undefined;
  }
}
const [s, ust] = await Promise.all([
  getSeries('/api/regime'),
  getSeries('/api/yield-curve?source=treasury&history=full'),
]);
const live = !!s?.fedLongHoldings?.length && !!s.repoUsage?.length && !!ust?.['1Y']?.length;

describe.skipIf(!live)('实盘验收(2026-12-27 用户定)', () => {
  const rows = live
    ? liquidityState({
        fedLong: s.fedLongHoldings,
        fedTotal: s.fedSecurities,
        rrp: s.reverseRepo,
        repo: s.repoUsage,
        sofr: s.sofr,
        iorb: s.iorb,
        y1: ust['1Y'],
        y10: ust['10Y'],
      }).filter((r) => r.date >= '2018-01-01' && r.date <= '2026-12-23')
    : [];
  const starts = (pick: (w: LiqWeek) => unknown) =>
    rows.flatMap((r, i) => (i && pick(rows[i - 1]) !== pick(r) ? [[r.date, pick(r)]] : []));
  const at = (d: string) => rows.find((r) => r.date === d)!;

  test('联储切换只有这几次', () => {
    expect(starts((w) => w.fed)).toEqual([
      ['2018-03-21', 'qt'],
      ['2019-11-20', 'hold'],
      ['2020-04-15', 'qe'],
      ['2022-06-01', 'hold'],
      ['2022-08-31', 'qt'],
      ['2026-01-21', 'hold'],
    ]);
  });

  test('水量只在 2020-04 转多、2024-11 转少(2025 年中 RRP 在 2000 亿上下来回不再跳)', () => {
    expect(starts((w) => w.rich)).toEqual([
      ['2020-04-15', true],
      ['2024-11-27', false],
    ]);
  });

  test('判定周不等准备金:12-23 已出,水温紧(1 年期 +16bp)、分布未报紧', () => {
    expect(at('2026-12-23')).toMatchObject({ p: { state: -1, chg: 16 }, g: { state: 0 } });
    expect(verdict(at('2026-12-23'))).toBe('tight');
  });

  test('2025-09-17 ~ 10-08 水温松、分布紧 = 分化', () => {
    expect(['2025-09-17', '2025-09-24', '2025-10-01', '2025-10-08'].map((d) => verdict(at(d)))).toEqual(
      Array(4).fill('split'),
    );
  });

  test('特殊日回购峰值:2026-12-16 往前 30 天 = 11-30 的 41.7B;SRF 设立前不列', () => {
    expect(repoSpike(s!.repoUsage, s!.sofr, '2026-12-16')?.date).toBe('2026-11-30');
    expect(repoSpike(s!.repoUsage, s!.sofr, '2020-03-31')).toBeUndefined();
  });
});
