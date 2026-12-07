import { describe, expect, test } from 'bun:test';
import { isBondHoliday } from '../calc/bondHolidays';
import {
  lastChange,
  type LiqRow,
  type LiqState,
  liquidityMarginal,
  netScore,
  specialDays,
  weeksInState,
} from './liquidityMarginal';

// 验收点(与原型 docs/research/liquidity_marginal_prototype.py 对过,见 handoff §4)用本机 dev server 的实盘数据验:
// 这几条序列(FRED / 财政部)读时现拉、不落库,也基本不改历史。dev server 没开就跳过,不挡 push
type Pt = { date: string; value: number };
const api = `http://localhost:${process.env.API_PORT ?? 3000}`;
async function getJson<T>(path: string): Promise<T | undefined> {
  try {
    const res = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(60_000) });
    return res.ok ? ((await res.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}
const [regime, ust] = await Promise.all([
  getJson<{ series: Record<string, Pt[]> }>('/api/regime'),
  getJson<{ series: Record<string, Pt[]> }>('/api/yield-curve?source=treasury&history=full'),
]);
const live = !!regime?.series.reserves?.length && !!ust?.series['1Y']?.length;
const rows = live
  ? liquidityMarginal({
      reserves: regime.series.reserves,
      repo: regime.series.repoUsage ?? [],
      sofr: regime.series.sofr ?? [],
      iorb: regime.series.iorb ?? [],
      y1: ust.series['1Y'],
      y10: ust.series['10Y'] ?? [],
    })
  : [];

function between(from: string, to: string) {
  return rows.filter((r) => r.date >= from && r.date <= to);
}
// key = 'raw' 对原型(原型的 Q / G 没有确认,P 有),'state' = 三维都加 2 周确认后的生效状态
function states(rs: LiqRow[], dim: 'q' | 'g' | 'p', key: 'raw' | 'state' = 'state') {
  return rs.map((r) => r[dim]?.[key]);
}
function all(rs: LiqRow[], dim: 'q' | 'g' | 'p', s: LiqState, key: 'raw' | 'state' = 'state') {
  return states(rs, dim, key).every((x) => x === s);
}
function at(d: string) {
  return rows.find((r) => r.date === d)!;
}

describe.skipIf(!live)('验收点(实盘数据,与原型输出对齐)', () => {
  test('2025 Q4:Q 原始紧 09-03 → 12-10,12-17 / 12-24 平,12-31 紧', () => {
    expect(at('2025-08-27').q?.raw).toBe(0);
    expect(all(between('2025-09-03', '2025-12-10'), 'q', -1, 'raw')).toBe(true);
    expect(states(between('2025-12-17', '2025-12-31'), 'q', 'raw')).toEqual([0, 0, -1]);
  });

  test('2025 Q4:G 原始紧 2025-09-10 → 2026-01-07', () => {
    expect(at('2025-09-03').g?.raw).toBe(0);
    expect(all(between('2025-09-10', '2026-01-07'), 'g', -1, 'raw')).toBe(true);
    expect(at('2026-01-14').g?.raw).toBe(0);
    // 10-29 那周 9 个普通日、6 天用回购
    expect(at('2025-10-29').g).toMatchObject({ nOrd: 9, nUse: 6 });
  });

  test('P:原始 02-25、生效 03-04 起紧;11-11 原始、11-18 确认紧至今', () => {
    expect(at('2026-02-25').p).toMatchObject({ state: 0, raw: -1, flavor: '熊平' });
    expect(at('2026-03-04').p?.state).toBe(-1);
    expect(at('2026-11-11').p).toMatchObject({ state: 0, raw: -1 });
    expect(all(between('2026-11-18', '2026-12-02'), 'p', -1)).toBe(true);
    // 截到 12-02 数:往后新的周会接着变
    expect(weeksInState(between('2018-01-01', '2026-12-02'), 'p')).toBe(3);
  });

  test('2022:Q 原始紧 39 周 / P 紧 50 周 / G 0 周紧', () => {
    const y = between('2022-01-01', '2022-12-31');
    const count = (dim: 'q' | 'g' | 'p', key: 'raw' | 'state') => states(y, dim, key).filter((s) => s === -1).length;
    expect(y.length).toBe(52);
    expect([count('q', 'raw'), count('p', 'state'), count('g', 'raw')]).toEqual([39, 50, 0]);
  });
});

describe.skipIf(!live)('Q / G 加 2 周确认后(2026-12-04 用户定)', () => {
  test('2025 Q4:Q 生效紧 09-10 → 12-17(12-31 单周闪紧被滤掉),G 生效紧 09-17 → 2026-01-14', () => {
    expect(states(between('2025-09-03', '2025-09-10'), 'q')).toEqual([0, -1]);
    expect(all(between('2025-09-10', '2025-12-17'), 'q', -1)).toBe(true);
    expect(all(between('2025-12-24', '2026-01-28'), 'q', 0)).toBe(true);
    expect(states(between('2025-09-10', '2025-09-17'), 'g')).toEqual([0, -1]);
    expect(all(between('2025-09-17', '2026-01-14'), 'g', -1)).toBe(true);
    expect(at('2026-01-21').g?.state).toBe(0);
  });

  test('双红 = 至少两维生效为紧:2025-09-17 → 12-17;12-02 那周只有 P 一维', () => {
    expect(at('2025-09-10').reds).toBe(1);
    expect(between('2025-09-17', '2025-12-17').every((r) => r.reds >= 2)).toBe(true);
    expect(at('2025-12-24').reds).toBe(1);
    expect(at('2026-12-02').reds).toBe(1);
  });

  test('净分(Q / P 松紧 + G 只计紧)不等于双红:2025-09-17 Q、G 紧而 P 松 → −1', () => {
    expect(at('2025-09-17')).toMatchObject({ reds: 2 });
    expect(netScore(at('2025-09-17'))).toBe(-1);
    expect(netScore(at('2025-11-05'))).toBe(-2);
    expect(netScore(at('2026-12-02'))).toBe(-1);
  });
});

describe.skipIf(!live)('净分里 G 只计紧(2026-12-07 用户定)', () => {
  test('G 松不加分:净分到不了 +3;2024-02-28 Q 平、G 松、P 紧:原来 G 松把 P 紧抵消成 0,现在是 −1', () => {
    expect(rows.some((r) => netScore(r) === 3)).toBe(false);
    expect(rows.some((r) => r.g?.state === 1 && r.q?.state === 1 && r.p?.state === 1)).toBe(true);
    expect(netScore(at('2024-02-28'))).toBe(-1);
  });

  test('G 由紧恢复照样 +1:2026-01-21 G 紧 → 平,净分 −1 → 0', () => {
    expect([netScore(at('2026-01-14')), netScore(at('2026-01-21'))]).toEqual([-1, 0]);
  });
});

describe.skipIf(!live)('最近生效变化(2026-12-04 用户定,替换「主导」)', () => {
  const upTo = (d: string) => lastChange(rows.filter((r) => r.date <= d));

  test('验收点(对方用原型 + 三维 2 周确认复算)', () => {
    expect(upTo('2025-10-29')).toEqual({ date: '2025-10-15', changes: [{ dim: 'p', from: 1, to: 0 }] });
    expect(upTo('2026-01-28')).toEqual({ date: '2026-01-21', changes: [{ dim: 'g', from: -1, to: 0 }] });
    expect(upTo('2026-03-04')).toEqual({
      date: '2026-03-04',
      changes: [
        { dim: 'q', from: 0, to: 1 },
        { dim: 'p', from: 0, to: -1 },
      ],
    });
    expect(upTo('2026-12-02')).toEqual({ date: '2026-11-18', changes: [{ dim: 'p', from: 0, to: -1 }] });
  });
});

describe.skipIf(!live)('IORB 前接 IOER、SRF 前回购不计(2026-12-04 用户定)', () => {
  test('G 从 2019-04-03 起;2019-09 回购危机:09-18 原始紧、09-25 生效紧(偏离 13bp)', () => {
    expect(rows.find((r) => r.g)?.date).toBe('2019-04-03');
    expect(at('2019-09-18').g).toMatchObject({ raw: -1, state: 0 });
    expect(at('2019-09-25').g).toMatchObject({ raw: -1, state: -1, dev: 13 });
  });

  test('2020 联储天天投放回购,不算有用量:2020-03 ~ 06 G 仍是松', () => {
    const y = between('2020-03-18', '2020-06-24');
    expect(y.every((r) => r.g?.nUse === 0)).toBe(true);
    expect(all(y, 'g', 1)).toBe(true);
  });
});

test.skipIf(!live)('债市日历与 SOFR 缺值逐日一致(工作日里 SOFR 没值 ⇔ 休市日)', () => {
  const sofr = regime!.series.sofr;
  const have = new Set(sofr.map((p) => p.date));
  const t0 = Date.parse(sofr[0].date);
  const days = Array.from({ length: (Date.parse(sofr[sofr.length - 1].date) - t0) / 86_400_000 + 1 }, (_, k) =>
    new Date(t0 + k * 86_400_000).toISOString().slice(0, 10),
  ).filter((d) => new Date(d).getUTCDay() % 6 !== 0);

  expect(days.filter((d) => !have.has(d) !== isBondHoliday(d))).toEqual([]);
});

test('特殊日按营业日推:当月未结束时月末取日历上的最后两个工作日', () => {
  // SOFR 只到 2026-11-18:11 月月末仍是 27(五)、30(一),不是数据里的 17、18
  const s = specialDays(['2026-11-02', '2026-11-16', '2026-11-17', '2026-11-18']);
  expect(['2026-11-27', '2026-11-30', '2026-11-02', '2026-11-16', '2026-11-17'].every((d) => s.has(d))).toBe(true);
  expect(s.has('2026-11-18')).toBe(false);
});
