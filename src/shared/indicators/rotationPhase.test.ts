import { describe, expect, it, test } from 'bun:test';
import { clampInput, inputsOf, isInputValue } from './index';
import { ROTATION_DEFAULTS, ROTATION_PHASE, rotationEpisodes, rotationSeries } from './rotationPhase';
import type { LinePoint } from './types';

// 合成一轮完整的 高切低 → 通杀 → 见底:分段线性插值,日期按自然日连续排
function day(i: number) {
  return new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
}
function path(knots: [number, number][], n: number) {
  return Array.from({ length: n }, (_, i) => {
    const k = knots.findIndex(([d]) => d >= i);
    if (k <= 0) return { date: day(i), value: knots[Math.max(k, 0)][1] };
    const [d0, v0] = knots[k - 1];
    const [d1, v1] = knots[k];
    return { date: day(i), value: v0 + ((v1 - v0) * (i - d0)) / (d1 - d0) };
  });
}

const N = 420;
// QQQ 200 日见顶 → 跌到 90(高切低)→ 300 日跌到 80(通杀)→ 反弹回 99(见底、走完)
const qqq = path(
  [
    [0, 90],
    [200, 100],
    [260, 90],
    [300, 80],
    [330, 90],
    [N, 99.5],
  ],
  N,
);
// XLP 200~260 日涨 12%(高切低),之后回撤 7%(通杀)
const xlp = path(
  [
    [0, 50],
    [200, 50],
    [260, 56],
    [290, 52],
    [N, 52],
  ],
  N,
);
// VIX:通杀确认前 26(没过 30),300 日附近冲到 35,之后回落到 20
const vix = path(
  [
    [0, 15],
    [260, 15],
    [270, 26],
    [285, 26],
    [295, 35],
    [305, 35],
    [320, 20],
    [N, 15],
  ],
  N,
);
function hy(v: number) {
  return qqq.map((p) => ({ date: p.date, value: v }));
}

describe('rotationEpisodes', () => {
  it('一轮走完:①② ③ 落在极值日,第一阶段 VIX 没过 30 = V 形,A 点在底', () => {
    const [e, ...rest] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    expect(rest).toEqual([]);
    expect(e.outcome).toBe('走完');
    expect(e.peakQ).toBe(day(200));
    expect(e.peakX).toBe(day(260));
    expect(e.bottom).toBe(day(300));
    expect(e.kind).toBe('V 形');
    expect(e.confirm1 < (e.confirm2 as string)).toBe(true);
    expect((e.confirm2 as string) < (e.confirm3 as string)).toBe(true);
    expect(e.lowsA).toEqual([day(300)]);
  });

  it('高切低确认当天 hyOas ≥ 6% → 信用危机型,不画标注', () => {
    const [e] = rotationEpisodes(qqq, xlp, vix, hy(6.5), []);
    expect(e.outcome).toBe('不算·信用危机型');
    expect(e.peakX).toBeUndefined();
  });
});

describe('rotationSeries', () => {
  it('底色 ① → ② 黄、② → ③ 红互不重叠;竖线落在极值日;分型标签挂在 ①', () => {
    const s = rotationSeries(qqq, xlp, vix, hy(3), []);
    const on = (rows: { date: string; value: number }[]) => rows.filter((p) => p.value === 1).map((p) => p.date);
    expect(on(s.rpRotate)[0]).toBe(day(200));
    expect(on(s.rpRotate).at(-1)).toBe(day(259));
    expect(on(s.rpKill)[0]).toBe(day(260));
    expect(on(s.rpKill).at(-1)).toBe(day(300));
    expect(s.rpLabel).toEqual([{ date: day(200), value: 2 }]);
    // 当时状态细带从各自的确认日起才亮(背景是倒推到极值日的)
    const [e] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    expect(on(s.rpNowRotate)[0]).toBe(e.confirm1);
    expect(on(s.rpNowKill)[0]).toBe(e.confirm2 as string);
    expect(on(s.rpNowBottom)[0]).toBe(e.confirm3 as string);
  });
});

describe('rotationEpisodes · A 候选', () => {
  it('数据截在 VIX ≥ 30 那一簇中间:A 标为候选(还会挪);走完的轮没有候选', () => {
    const cut = (s: { date: string; value: number }[]) => s.slice(0, 301); // 截到第 300 天,VIX 35 还在
    const [open] = rotationEpisodes(cut(qqq), cut(xlp), cut(vix), cut(hy(3)), []);
    expect(open.outcome).toBe('进行中·通杀');
    expect(open.lowsAOpen).toEqual([day(300)]);
    expect(rotationSeries(cut(qqq), cut(xlp), cut(vix), cut(hy(3)), []).rpLowACandidate).toEqual([
      { date: day(300), value: 1 },
    ]);

    const [done] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    expect(done.lowsAOpen).toEqual([]);
  });
});

describe('rotationEpisodes · A 候选(见底后)', () => {
  it('进行中·见底、③ + 5 天之后同一簇 VIX ≥ 30 还在延续:A 仍是候选', () => {
    // 底在第 300 天;312 / 318 / 323 / 329 天把 VIX 抬到 31(相隔都 ≤ 7 天,和 300 日那一簇连成一簇),
    // 第 325 天 QQQ 反弹满 10% 且 VIX < 25 → 见底确认;数据截到第 330 天
    const n = 331;
    const hot = new Set([312, 318, 323, 329]);
    const v2 = vix.slice(0, n).map((p, i) => (hot.has(i) ? { ...p, value: 31 } : p));
    const [e] = rotationEpisodes(qqq.slice(0, n), xlp.slice(0, n), v2, hy(3).slice(0, n), []);

    expect(e.outcome).toBe('进行中·见底');
    expect(e.bottom).toBe(day(300));
    expect(e.lowsAOpen).toEqual([day(300)]);
  });
});

describe('rotationSeries · 当时状态与最终阶段不一致', () => {
  it('XLP 再创新高把通杀撤销:细带上那几天是通杀、之后变回高切低;背景(最终阶段)那段不是通杀', () => {
    // 通杀约在第 281 天确认;第 285 天把 XLP 抬到 57,超过 ② 的 56 → 退回高切低
    const x2 = xlp.map((p, i) => (i === 285 ? { ...p, value: 57 } : p));
    const s = rotationSeries(qqq, x2, vix, hy(3), []);
    const on = (rows: { date: string; value: number }[]) => rows.filter((p) => p.value === 1).map((p) => p.date);
    expect(on(s.rpNowKill)).toContain(day(284));
    expect(on(s.rpNowRotate)).toContain(day(285));
    expect(on(s.rpKill)).not.toContain(day(284));
  });
});

describe('rotationEpisodes · ② 要在死叉之后', () => {
  it('XLP 在 QQQ 刚见顶(EMA20 还没下穿 EMA50)时就见顶:② 不落在那天,改从死叉那天起找', () => {
    // XLP 第 205 天冲到 58(QQQ 第 200 天才见顶,还没死叉),回落后第 260 天反弹到 57 再往下:
    // 不看死叉 ② 会是 205,看死叉则是死叉之后的高点 260
    const x2 = path(
      [
        [0, 50],
        [200, 50],
        [205, 58],
        [225, 54],
        [260, 57],
        [290, 52],
        [N, 52],
      ],
      N,
    );
    const [e] = rotationEpisodes(qqq, x2, vix, hy(3), []);
    expect(e.peakX).toBe(day(260));
  });
});

describe('rotationEpisodes · 磨底型要周线背离', () => {
  it('第一阶段 VIX 到过 30(磨底型)、QQQ 只有一个低点(没有周线背离):不认 A、不判见底', () => {
    // 第 240 天(高切低期间)VIX 冲到 31 → 磨底型;QQQ 平滑地只探一次底,周线没有「更低的低点 + 指标更高」
    const v2 = vix.map((p, i) => (i === 240 ? { ...p, value: 31 } : p));
    const [e] = rotationEpisodes(qqq, xlp, v2, hy(3), []);
    expect(e.kind).toBe('磨底型');
    expect(e.lowsA).toEqual([]);
    expect(e.bottom).toBeUndefined();
    expect(e.outcome).toBe('进行中·通杀');
  });
});

describe('rotationEpisodes · 确认日', () => {
  it('每一波恐慌只记一个确认日 = 这一波 A 第一次出现在屏幕上的那天;A 之后往下挪不再重复记', () => {
    const [e] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    expect(e.actionDays).toHaveLength(1);
    // V 形:A 当天就出现,确认日落在这一波第一个 VIX ≥ 30 的日子到最终 A 之间
    expect(e.actionDays[0] <= (e.lowsA[0] as string)).toBe(true);
  });
});

describe('rotationSeries · 作废轮的确认日', () => {
  it('通杀里已出现确认、之后 XLP 创新高撤销并最终未通杀:确认箭头保留(当时屏幕上出现过)', () => {
    // 第 300 天 A 出现;第 310 天起 XLP 抬到 57 并一直停在那,超过 ② 的 56 → 退回高切低,QQQ 收复 → 未通杀
    const x2 = xlp.map((p, i) => (i >= 310 ? { ...p, value: 57 } : p));
    const [e] = rotationEpisodes(qqq, x2, vix, hy(3), []);
    expect(e.outcome).toBe('未通杀');
    expect(e.actionDays).toHaveLength(1);
    expect(rotationSeries(qqq, x2, vix, hy(3), []).rpAction).toEqual([{ date: e.actionDays[0], value: 1 }]);
  });
});

describe('rotationEpisodes · 通杀要 COR1M ≥ 30', () => {
  const cor = (f: (i: number) => number) => qqq.map((p, i) => ({ date: p.date, value: f(i) }));

  it('COR1M < 30 时不进通杀:防守腿回撤、VIX 都够了也只停在高切低,最后 QQQ 回到高点附近记未通杀', () => {
    const [ref] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    // 前提:不带 COR1M 时这一轮真进过通杀
    expect(ref.confirm2).toBeDefined();

    const [e] = rotationEpisodes(
      qqq,
      xlp,
      vix,
      hy(3),
      cor(() => 27),
    );
    expect(e.confirm2).toBeUndefined();
    expect(e.outcome).toBe('未通杀');
    expect(
      rotationSeries(
        qqq,
        xlp,
        vix,
        hy(3),
        cor(() => 27),
      ).rpNowKill.some((p) => p.value === 1),
    ).toBe(false);
  });

  it('COR1M 后来升过 30:通杀确认推迟到升过 30 那天', () => {
    const [ref] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    const k = qqq.findIndex((p) => p.date === ref.confirm2) + 3;
    const [e] = rotationEpisodes(
      qqq,
      xlp,
      vix,
      hy(3),
      cor((i) => (i < k ? 27 : 31)),
    );
    expect(e.confirm2).toBe(qqq[k].date);
  });

  it('COR1M 起点之前(2006 前)没数据的日子不查这一条,按原逻辑走', () => {
    const [ref] = rotationEpisodes(qqq, xlp, vix, hy(3), []);
    const k = qqq.findIndex((p) => p.date === ref.confirm2) + 5;
    const [e] = rotationEpisodes(qqq, xlp, vix, hy(3), cor(() => 20).slice(k));
    expect(e).toEqual(ref);
  });
});

describe('阈值是参数', () => {
  it('缺省参数 = ROTATION_DEFAULTS,结果不变', () => {
    expect(rotationSeries(qqq, xlp, vix, hy(4), [], ROTATION_DEFAULTS)).toEqual(
      rotationSeries(qqq, xlp, vix, hy(4), []),
    );
  });

  it('恐慌线调到 VIX ≥ 40:合成数据最高 35,没有确认箭头', () => {
    // 前提:缺省(VIX ≥ 30)时有一个确认箭头,别写成恒真
    expect(rotationSeries(qqq, xlp, vix, hy(4), []).rpAction.length).toBeGreaterThan(0);
    expect(rotationSeries(qqq, xlp, vix, hy(4), [], { ...ROTATION_DEFAULTS, botV: 40 }).rpAction).toEqual([]);
  });

  it('HY 上限调到 3:常数 4 的 HY 让这一轮变成信用危机型,最终阶段背景不画', () => {
    expect(rotationSeries(qqq, xlp, vix, hy(4), []).rpRotate.some((p) => p.value === 1)).toBe(true);
    const r = rotationSeries(qqq, xlp, vix, hy(4), [], { ...ROTATION_DEFAULTS, hyMax: 3 });
    expect(r.rpRotate.every((p) => p.value === 0)).toBe(true);
  });
});

// ── 指标(「特色指标 › 攻防」上格画的就是它):包装 rotationSeries,读数要和它逐点相同
type Pt = { date: string; value: number };
function lp(p: Pt[]): LinePoint[] {
  return p.map((x) => ({ time: x.date, value: x.value }));
}
function runIndicator(q: Pt[], x: Pt[], v: Pt[], h: Pt[], inputs = inputsOf('rotationPhase')) {
  const out = ROTATION_PHASE.compute(lp(q), inputs, {
    daily: true,
    autoYear: false,
    // COR1M 常数 40:过通杀门槛,结果同不带 COR1M 的 rotationSeries
    series: { def: lp(x), vix: lp(v), hy: lp(h), cor: lp(q.map((p) => ({ date: p.date, value: 40 }))) },
  });
  const keys = ROTATION_PHASE.plots(inputs).map((p) => p.key);
  return (k: string) => out[keys.indexOf(k)];
}
function lit(s: LinePoint[], k: number) {
  return s.filter((p) => p.value === k).map((p) => p.time);
}
function on(rows: Pt[]) {
  return rows.filter((r) => r.value === 1).map((r) => r.date);
}

// 第二轮:第一轮走完后 QQQ 没回到旧高(99 < 100)又跌,XLP 再涨 → 两轮共用同一个 ①(第 200 天的 250 日高点)
const N2 = 560;
const qqq2 = path(
  [
    [0, 90],
    [200, 100],
    [260, 90],
    [300, 80],
    [330, 90],
    [400, 99],
    [440, 93],
    [470, 85],
    [500, 92],
    [N2, 99],
  ],
  N2,
);
const xlp2 = path(
  [
    [0, 50],
    [200, 50],
    [260, 56],
    [290, 52],
    [400, 52],
    [450, 58],
    [475, 54],
    [N2, 54],
  ],
  N2,
);
const vix2 = path(
  [
    [0, 15],
    [260, 15],
    [270, 26],
    [285, 26],
    [295, 35],
    [305, 35],
    [320, 20],
    [440, 15],
    [455, 26],
    [465, 35],
    [475, 35],
    [490, 20],
    [N2, 15],
  ],
  N2,
);
const hy2 = qqq2.map((p) => ({ date: p.date, value: 4 }));

describe('轮动阶段指标', () => {
  test('与 rotationSeries 逐点相同:背景按类拆、箭头值原样', () => {
    const ref = rotationSeries(qqq, xlp, vix, hy(4), []);
    const at = runIndicator(qqq, xlp, vix, hy(4));

    expect(lit(at('finalRotate'), 0)).toEqual(on(ref.rpRotate));
    expect(lit(at('finalKill'), 0)).toEqual(on(ref.rpKill));
    expect(lit(at('now'), 0)).toEqual(on(ref.rpNowRotate));
    expect(lit(at('now'), 1)).toEqual(on(ref.rpNowKill));
    expect(lit(at('now'), 2)).toEqual(on(ref.rpNowBottom));
    expect(at('label').map((p) => [p.time, p.value])).toEqual(ref.rpLabel.map((r) => [r.date, r.value]));
    expect(at('action').map((p) => p.time)).toEqual(ref.rpAction.map((r) => r.date));
    expect(at('candidate').map((p) => p.time)).toEqual(ref.rpLowACandidate.map((r) => r.date));
    // 合成数据要真走出过一轮,否则上面全是空数组
    expect(lit(at('finalKill'), 0).length).toBeGreaterThan(0);
    expect(at('action').length).toBeGreaterThan(0);
  });

  test('相邻两轮共用 ① 时最终阶段高切低和通杀会同一天都亮:两样分开输出,都保留', () => {
    const ref = rotationSeries(qqq2, xlp2, vix2, hy2, []);
    const both = ref.rpRotate.filter((p, i) => p.value === 1 && ref.rpKill[i].value === 1).map((p) => p.date);
    // 前提:这组数据真有重叠的日子
    expect(both.length).toBeGreaterThan(0);
    const at = runIndicator(qqq2, xlp2, vix2, hy2);
    expect(lit(at('finalRotate'), 0)).toEqual(on(ref.rpRotate));
    expect(lit(at('finalKill'), 0)).toEqual(on(ref.rpKill));
  });

  test('两轮共用 ① 时分型标签同一天有两个:两个都留(同原固定面板)', () => {
    const ref = rotationSeries(qqq2, xlp2, vix2, hy2, []);
    // 前提:算法给了同一天两个标签
    expect(new Set(ref.rpLabel.map((r) => r.date)).size).toBeLessThan(ref.rpLabel.length);
    const label = runIndicator(qqq2, xlp2, vix2, hy2)('label');
    expect(label.map((p) => [p.time, p.value])).toEqual(ref.rpLabel.map((r) => [r.date, r.value]));
  });

  test('缺 HY(或 XLP / VIX)整个不画:判不出信用危机型,画了会把它误画进来', () => {
    const at = runIndicator(qqq, xlp, vix, []);
    expect(ROTATION_PHASE.plots(inputsOf('rotationPhase')).every((p) => at(p.key).length === 0)).toBe(true);
  });

  test('缺 COR1M 整个不画:挡不住假通杀', () => {
    const out = ROTATION_PHASE.compute(lp(qqq), inputsOf('rotationPhase'), {
      daily: true,
      autoYear: false,
      series: { def: lp(xlp), vix: lp(vix), hy: lp(hy(4)) },
    });
    expect(out.every((p) => p.length === 0)).toBe(true);
  });

  test('参数生效:恐慌线调到 VIX ≥ 40 没有确认箭头', () => {
    const at = runIndicator(qqq, xlp, vix, hy(4), { ...inputsOf('rotationPhase'), botV: 40 });
    expect(at('action')).toEqual([]);
  });

  // 同 AGENTS.md「无前视」:不标 repaints 的输出(当时细带、确认箭头),截到哪天算、那天之前的值都和全段一样。
  // 通用的无前视用例主源是正弦线,轮动阶段一个点都不亮,所以在这里用真走出过轮次的数据单独测
  test.each([
    ['一轮', qqq, xlp, vix, hy(4)],
    ['两轮共用 ①', qqq2, xlp2, vix2, hy2],
  ] as const)('无前视(%s):当时细带与确认箭头截到哪天算都不变', (_, q, x, v, h) => {
    const plots = ROTATION_PHASE.plots(inputsOf('rotationPhase'));
    const asOf = plots.filter((p) => !p.repaints).map((p) => p.key);
    expect(asOf).toEqual(['action', 'now']);
    const full = runIndicator(q, x, v, h);
    // 前提:当时细带三类都亮过、有确认箭头
    expect([0, 1, 2].every((k) => lit(full('now'), k).length > 0)).toBe(true);
    expect(full('action').length).toBeGreaterThan(0);

    // 截点覆盖状态切换和确认日前后:从第 200 天起每 5 天截一次
    Array.from({ length: Math.floor((q.length - 200) / 5) }, (_, k) => 200 + k * 5).forEach((n) => {
      const cut = q[n - 1].date;
      const part = runIndicator(q.slice(0, n), x.slice(0, n), v.slice(0, n), h.slice(0, n));
      asOf.forEach((key) => {
        expect(part(key)).toEqual(full(key).filter((p) => p.time <= cut));
      });
    });
  });
});

test('高切低入口阈值不能高于「本轮结束」门槛(resetQ):否则进去第二天就被判结束、细带逐日来回跳', () => {
  const rotQ = ROTATION_PHASE.inputs?.rotQ;
  if (rotQ?.kind !== 'number') throw new Error('rotQ 应是数值参数');
  expect(rotQ.max).toBe(ROTATION_DEFAULTS.resetQ);
  expect(isInputValue(rotQ, -0.02)).toBe(false);
  expect(clampInput(rotQ, -0.02)).toBe(ROTATION_DEFAULTS.resetQ);
  expect(isInputValue(rotQ, ROTATION_DEFAULTS.rotQ)).toBe(true);
});
