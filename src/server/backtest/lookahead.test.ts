import { expect, test } from 'bun:test';
import type { Decision } from './engine';
import { checkPointInTime, type Raw, sampleCutoffs, truncateRaw } from './lookahead';

const dates = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
const raw: Raw = {
  PX: dates.map((date, i) => ({ date, value: 100 + 10 * Math.sin(i) })),
  // 周度数据,标签日当天收盘后还拿不到(第二天才发)
  WEEKLY: dates.filter((_, i) => i % 7 === 0).map((date, i) => ({ date, value: i % 2 })),
};
const avail = { WEEKLY: (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10) };

// 老实策略:昨天收盘比前天高就持有
function honest(r: Raw): Decision[] {
  return r.PX.map((p, i) => ({ date: p.date, w: { PX: i >= 2 && r.PX[i - 1].value > r.PX[i - 2].value ? 1 : 0 } }));
}
// 偷看明天:明天比今天高就持有
function peeking(r: Raw): Decision[] {
  return r.PX.map((p, i) => ({ date: p.date, w: { PX: (r.PX[i + 1]?.value ?? 0) > p.value ? 1 : 0 } }));
}
// 周度数据在标签日当天就用(实际第二天才发)
function earlyWeekly(r: Raw): Decision[] {
  return r.PX.map((p) => {
    const w = r.WEEKLY.filter((x) => x.date <= p.date).at(-1)?.value ?? 0;
    return { date: p.date, w: { PX: w } };
  });
}

test('截断按可得日:周度点要到标签日次日才进来', () => {
  expect(truncateRaw(raw, avail, dates[7]).WEEKLY.map((p) => p.date)).toEqual([dates[0]]);
  expect(truncateRaw(raw, avail, dates[8]).WEEKLY.map((p) => p.date)).toEqual([dates[0], dates[7]]);
});

test('老实策略逐日校验全部通过', () => {
  const r = checkPointInTime(honest, raw, avail, dates);
  expect(r.checked).toBe(dates.length);
  expect(r.mismatches).toEqual([]);
});

test('偷看明天的策略被拦下', () => {
  expect(checkPointInTime(peeking, raw, avail, dates).mismatches.length).toBeGreaterThan(0);
});

test('要等明天的数据才出今天的决定(缺了就不出那一行)也算不一致,不跳过', () => {
  const waits = (r: Raw): Decision[] =>
    r.PX.slice(0, -1).map((p, i) => ({ date: p.date, w: { PX: r.PX[i + 1].value > p.value ? 1 : 0 } }));
  const r = checkPointInTime(waits, raw, avail, dates.slice(0, -1));
  expect(r.checked).toBe(dates.length - 1);
  expect(r.mismatches).toHaveLength(dates.length - 1);
});

test('发布日前就用了周度数据也被拦下(前提是 avail 登记了)', () => {
  const r = checkPointInTime(earlyWeekly, raw, avail, dates);
  expect(r.mismatches.map((m) => m.date)).toContain(dates[7]);
  expect(checkPointInTime(earlyWeekly, raw, {}, dates).mismatches).toEqual([]);
});

test('抽查点含每次换仓那天和前一天、最后一天', () => {
  const d = honest(raw);
  const cut = sampleCutoffs(d, 3);
  const changed = d.filter((x, i) => i > 0 && x.w.PX !== d[i - 1].w.PX).map((x) => x.date);
  expect(changed.every((c) => cut.includes(c))).toBe(true);
  expect(cut).toContain(dates[dates.length - 1]);
});
