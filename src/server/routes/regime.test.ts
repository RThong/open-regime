import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { nearMinusFar } from '../analytics/termStructure';

// 两条期限结构价差(VX1−V3 与 VIX−VIX3M)的**减号方向**必须一致 —— 这是这条线上唯一
// 「写反了不报错、只让人把图读反一格」的地方。
//
// ⚠️ 方向**锁不住在测试里**,这一点要说清楚:方向由调用点决定,而测一个纯函数永远是绿的
// (前端那两格共用同一个 signed 渲染,喂同样的数必然同色,更是恒真)。真正的防线是把入参
// 改成具名的 `{ near, far }` —— 写反就得写成 `{ near: 三个月, far: 三十天 }`,阅读时自明地荒谬。
// 下面测的是这个入口本身的语义,以及两格共用它这个事实。
test('nearMinusFar:近端 − 远端,正 = backwardation', () => {
  const d = (value: number) => [{ date: '2021-01-04', value }];

  // 近端高于远端(倒挂)→ 正
  expect(nearMinusFar({ near: d(30), far: d(25) })[0]!.value).toBe(5);
  // 近端低于远端(常态 contango)→ 负
  expect(nearMinusFar({ near: d(15), far: d(18) })[0]!.value).toBe(-3);
});

// 内连接:两腿更新不同步时宁可少一根,也不拿旧的一腿配新的另一腿。
// VIX3M 是实时外拉、VX1/VX3 来自库,不同步是常态而非例外。
// (换回 subtractAligned 那种前向填充,第一条断言就会红。)
test('nearMinusFar:只在两腿都有当日观测时出点,不前向填充', () => {
  const near = [
    { date: '2021-01-04', value: 20 },
    { date: '2021-01-05', value: 21 }, // 远端这天没有 → 整根不出
  ];
  const far = [{ date: '2021-01-04', value: 18 }];

  expect(nearMinusFar({ near, far })).toEqual([{ date: '2021-01-04', value: 2 }]);
});

// 空腿(CBOE 某个符号 404 / 空 CSV)→ 空数组,由路由那侧归入 unavailable,不出这一格。
test('nearMinusFar:任一腿为空 → 空结果', () => {
  const d = [{ date: '2021-01-04', value: 20 }];
  expect(nearMinusFar({ near: [], far: d })).toEqual([]);
  expect(nearMinusFar({ near: d, far: [] })).toEqual([]);
});

// ── 缓存命中路径必须重读「独立 job 写库」的序列 ─────────────────────────────
//
// 这条是实际踩过的:GPU 四条由 cryptoDaily 的独立 job 写库,当时缓存条件又放宽了「gpu 缺失也缓存」,
// 合起来把「GPU 不可用」这个状态缓存住并卡满 TTL(6h)—— job 跑完了面板还说不可用。
// (那个豁免 2026-12-03 换 Ornn 时已删。)
//
// 结构上的修法是让主路径与缓存命中路径共用同一份 JOB_WRITTEN_SERIES。下面锁的是**剩下那个
// 会静默出错的点**:缓存命中时要把旧的 unavailable 条目剔掉再塞新的,剔除若按 'gpu' 前缀做,
// 往名单里加一条不叫 gpu* 的(vix 就是)就会漏剔、unavailable 里出现重复。所以按 key 集合剔。
import { Database } from 'bun:sqlite';
import { migrate } from '../storage/db';
import { readDbBacked } from './regimeDb';
import {
  shouldCache,
  EIA_SERIES,
  ESTAT_SERIES,
  fillFromPrev,
  carryMonitorAux,
  withMonitorFallback,
  mergeDbRead,
  resolveSofr,
  resolveJgbVix,
  resolveCape,
} from './regimePolicy';
import { JOB_WRITTEN_SERIES, DB_BACKED_KEYS } from './regimeKeys';

test('JOB_WRITTEN_SERIES:out 键唯一、symbol 唯一', () => {
  const outs = JOB_WRITTEN_SERIES.map(([out]) => out);
  const syms = JOB_WRITTEN_SERIES.map(([, sym]) => sym);

  expect(new Set(outs).size).toBe(outs.length);
  expect(new Set(syms).size).toBe(syms.length);
});

// 缓存命中时要按 key 剔掉旧的 unavailable 条目、再塞新读到的。DB_BACKED_KEYS 漏一个,
// 那一格的旧条目就剔不掉 —— 结果是 unavailable 里出现重复项、甚至"既说不可用又给了数据"。
//
// ⚠️ 这条**必须真的调用 readDbBacked**。上一版是拿 DB_BACKED_KEYS 去比它自己的构造成分
// (JOB_WRITTEN_SERIES + 硬编码那四个),由构造保证恒真 —— 而它声称要挡的场景恰恰是
// "往 readDbBacked 里加了第五个 ad-hoc key 却忘了同步 DB_BACKED_KEYS",那种改动照旧全绿。
// 空库跑一次,unavailable 就是它能产出的 key 全集,拿这个比才挡得住。
test('DB_BACKED_KEYS 等于 readDbBacked 实际产出的 key 全集', () => {
  const db = new Database(':memory:');
  migrate(db);
  try {
    // 空库 → 每一格都进 unavailable,于是 unavailable 就是全集。
    const { unavailable, series } = readDbBacked(db, [], [], []);

    expect(series).toEqual({});
    expect(new Set(unavailable)).toEqual(new Set(DB_BACKED_KEYS));
  } finally {
    db.close();
  }
});

function ok(u: string[], hasEiaKey: boolean, hasEstatKey = true) {
  return shouldCache(u, { hasEiaKey, hasEstatKey });
}

test('shouldCache:全成功 → 缓存', () => {
  expect(ok([], true)).toBe(true);
});

test('shouldCache:SEC 缺席是常态,不挡缓存;独立 job 写的其它序列(GPU / ISM)缺了要挡', () => {
  expect(ok(['fund:NVDA:fcf'], true)).toBe(true);
  expect(ok(['gpuB300'], true)).toBe(false);
  expect(ok(['ismMfg'], true)).toBe(false);
});

test('shouldCache:没配 EIA key 时那 14 条恒缺,必须豁免 —— 否则缓存永久关不上', () => {
  // 这正是回归点:不豁免的话每次请求都会重拉 FRED/CBOE/Yahoo 全套上游。
  expect(ok([...EIA_SERIES], false)).toBe(true);
  expect(ok([...EIA_SERIES, 'fund:NVDA:fcf'], false)).toBe(true);
});

test('shouldCache:配了 key 还缺 = 真失败,照旧挡住缓存等下次重试', () => {
  expect(ok([...EIA_SERIES], true)).toBe(false);
  expect(ok(['distStocksZ5y'], true)).toBe(false);
});

test('shouldCache:豁免只覆盖 EIA 那 14 条,别的源缺席照样挡', () => {
  expect(ok(['hyOas'], false)).toBe(false);
  expect(ok([...EIA_SERIES, 'hyOas'], false)).toBe(false);
});

test('shouldCache:没配 e-Stat appId 时新核心核心 CPI 恒缺 → 豁免;配了还缺 → 挡', () => {
  expect(ok([...ESTAT_SERIES], true, false)).toBe(true);
  expect(ok([...ESTAT_SERIES], true, true)).toBe(false);
});

test('EIA_SERIES 必须与路由实际发出的那批 EIA 线一致(手抄名单的防漂移锁)', () => {
  // 回归点:名单漏一条 → 缺 key 时那条不在豁免里 → shouldCache 恒 false → 缓存永久关不上。
  // 「实际发出哪些」的真源是 regime.ts 里 put() 那一段;这里用源码文本对齐,避免跑真实网络。
  const src = readFileSync(new URL('./regime.ts', import.meta.url), 'utf8');
  const seg = src.slice(src.indexOf("put('refUtil'"), src.indexOf("put('rbobYoy'"));
  const actual = [...seg.matchAll(/put\(\s*'([A-Za-z0-9]+)'/g)].map((m) => m[1]);

  expect(actual.length).toBeGreaterThan(0);
  expect([...EIA_SERIES].sort()).toEqual([...new Set(actual)].sort() as (typeof EIA_SERIES)[number][]);
});

// 现拉失败的外部源用上一份顶上(面板标「沿用上次」);库读的不补(每次请求都重读库,缺了就是真缺)。
test('fillFromPrev:只补外部源的缺口,记入 fallback;库读的与上一份也没有的照旧 unavailable', () => {
  const p = (value: number) => [{ date: '2026-10-16', value }];
  const prev = {
    series: { refUtil: p(90), usd: p(100), move: p(80), 'fund:NVDA:gm': p(70) },
    unavailable: [],
    ohlc: { usd: [{ time: '2026-10-16', open: 1, high: 2, low: 0.5, close: 1.5 }] },
  };
  const fresh = {
    series: { vix: p(20) },
    unavailable: ['refUtil', 'usd', 'move', 'fund:NVDA:gm', 'gasRetail'],
    ohlc: {},
  };

  const out = fillFromPrev(fresh, prev);
  expect(out.series).toEqual({ vix: p(20), refUtil: p(90), usd: p(100) });
  expect(out.ohlc).toEqual({ usd: prev.ohlc.usd });
  expect(out.fallback).toEqual(['refUtil', 'usd']);
  expect(out.unavailable).toEqual(['move', 'fund:NVDA:gm', 'gasRetail']);
});

test('fillFromPrev:只有蜡烛的 btc 也补得回来', () => {
  const btc = [{ time: '2026-10-16', open: 1, high: 2, low: 0.5, close: 1.5 }];
  const out = fillFromPrev(
    { series: {}, unavailable: ['btc'], ohlc: {} },
    { series: {}, unavailable: [], ohlc: { btc } },
  );

  expect(out.ohlc).toEqual({ btc });
  expect(out.fallback).toEqual(['btc']);
  expect(out.unavailable).toEqual([]);
});

test('fillFromPrev:没有上一份 → 原样返回', () => {
  const fresh = { series: {}, unavailable: ['refUtil'] };
  expect(fillFromPrev(fresh, undefined)).toBe(fresh);
});

// 缓存(尤其是重启后读回的盘上快照)里的库读序列是旧的:必须整批剔掉再塞本次读库结果,
// 库里这次没有的 key 不能拿缓存旧值冒充。
test('mergeDbRead:剔掉缓存里的库读 key,外部源 key 保留,本次读库结果覆盖', () => {
  const p = (value: number) => [{ date: '2026-10-16', value }];
  const cached = {
    series: { cor1m: p(2.8), move: p(80), 'fund:NVDA:gm': p(70), pcEquity: p(0.6) },
    ohlc: { usd: [], btc: [] },
    unavailable: ['refUtil', 'fund:AMD:gm', 'gpuB300'],
  };
  const sec = { series: { 'fund:MU:gm': p(40) }, unavailable: ['fund:NVDA:gm'] };
  const job = { series: { move: p(81) }, unavailable: ['pcEquity'] };

  const out = mergeDbRead(cached, [sec, job]);
  expect(out.series).toEqual({ cor1m: p(2.8), 'fund:MU:gm': p(40), move: p(81) }); // 旧 NVDA / pcEquity 不冒充
  expect(Object.keys(out.ohlc ?? {})).toEqual(['usd', 'btc']); // 蜡烛都是现拉的(btc 2026-11-17 起),原样保留
  expect(out.unavailable).toEqual(['refUtil', 'fund:NVDA:gm', 'pcEquity']);
});

test('resolveSofr:现拉到 → 用现拉;没拉到且有上一份 → 用上一份并把四条加息次数标 fallback;都没有 → 空', () => {
  const live = [{ date: '2026-10-19', value: 3.85 }];
  const prev = [{ date: '2026-10-16', value: 3.84 }];

  expect(resolveSofr(live, prev)).toEqual({ sofrLive: live, fallback: [] });
  expect(resolveSofr(undefined, prev)).toEqual({
    sofrLive: prev,
    fallback: ['oisHikes3m', 'oisHikes6m', 'oisHikes12m', 'oisHikes2y'],
  });
  expect(resolveSofr([], undefined)).toEqual({ sofrLive: [], fallback: [] });
});

test('resolveJgbVix:没降级原样用;单源降级有上一份 → 历史沿用、新点用单源补并标沿用;冷启动 → 单源顶着', () => {
  const pt = (date: string, value: number) => ({ date, value });
  const prev = [pt('2026-11-10', 4.5), pt('2026-11-11', 4.6)];
  const single = [pt('2026-11-04', 9), pt('2026-11-11', 9), pt('2026-11-12', 4.7)];

  expect(resolveJgbVix({ points: single, degraded: false }, prev)).toEqual({ points: single, usedPrev: false });
  // 上一份最后一天(11-11)及之前用上一份;之后的 11-12 来自单源
  expect(resolveJgbVix({ points: single, degraded: true }, prev)).toEqual({
    points: [...prev, pt('2026-11-12', 4.7)],
    usedPrev: true,
  });
  expect(resolveJgbVix({ points: single, degraded: true }, undefined)).toEqual({ points: single, usedPrev: false });
  expect(resolveJgbVix(null, prev)).toEqual({ points: undefined, usedPrev: false });
});

describe('resolveCape', () => {
  const pts = (date: string, value: number) => [{ date, value }];
  const shiller = pts('2026-11-01', 39.4);
  const multpl = pts('2026-11-01', 39.8);
  const yale = pts('2023-09-01', 30.8);
  const prevCape = pts('2026-10-01', 40.1);

  test('主站有 → 用主站;主站没有 → multpl(空数组也算没有)', () => {
    expect(resolveCape({ shillerdata: shiller, multpl, yale }, prevCape)).toEqual({ points: shiller, stale: false });
    expect(resolveCape({ shillerdata: [], multpl, yale }, prevCape)).toEqual({ points: multpl, stale: false });
  });

  test('两个都没有、上一份里有 cape → null,交给 fillFromPrev 沿用;绝不用耶鲁盖掉更新的上一份', () => {
    expect(resolveCape({ shillerdata: [], multpl: [], yale }, prevCape)).toEqual({ points: null, stale: false });
  });

  test('冷启动(没有上一份,或上一份里没有 cape)→ 耶鲁顶着并标 stale;耶鲁也没有 → null', () => {
    expect(resolveCape({ shillerdata: [], multpl: [], yale }, undefined)).toEqual({ points: yale, stale: true });
    expect(resolveCape({ shillerdata: [], multpl: [], yale }, [])).toEqual({ points: yale, stale: true });
    expect(resolveCape({ shillerdata: [], multpl: [], yale: [] }, undefined)).toEqual({ points: null, stale: false });
  });
});

test('carryMonitorAux:产业监控的三样辅助输入没拉到就沿用上一份,并报出沿用了哪几样;拉到了用新的', () => {
  const prev = {
    body: { series: {}, unavailable: [] },
    moveLive: [],
    sofrLive: [],
    monitorPrices: { SMH: [{ date: '2026-12-10', value: 300 }] },
    firstFiled: { MSFT: { '2026-09-30': '2026-10-28' } },
    buyerRows: [{ q: '2026Q3', date: '2026-09-30', nopat: 1, rev: 2, ic: 3 }],
  };
  const fresh = {
    monitorPrices: { SMH: [{ date: '2026-12-11', value: 301 }] },
    firstFiled: undefined,
    buyerRows: undefined,
  };
  const { aux, carried } = carryMonitorAux(fresh, prev);

  expect(aux.monitorPrices).toBe(fresh.monitorPrices);
  expect(aux.firstFiled).toBe(prev.firstFiled);
  expect(aux.buyerRows).toBe(prev.buyerRows);
  expect(carried).toEqual(['firstFiled', 'buyerRows']);
  // 上一份也没有(冷启动 / 没配 SEC UA)→ 照旧没有,不算沿用
  expect(carryMonitorAux({}, undefined).carried).toEqual([]);
});

test('withMonitorFallback:铜拉取失败(fillFromPrev 补回、标 lmeCopper3m)→ 综合分 imScore / imCoverage 都标「沿用上次」', () => {
  const out = withMonitorFallback(['lmeCopper3m']);
  expect(out).toContain('imScore');
  expect(out).toContain('imCoverage');
  // WACC 软标同理;已标过的不重复;不相关的源沿用不连带综合分
  expect(withMonitorFallback(['buyerWacc', 'imScore'])).toEqual(['buyerWacc', 'imScore', 'imCoverage']);
  expect(withMonitorFallback(['vix'])).toEqual(['vix']);
});
