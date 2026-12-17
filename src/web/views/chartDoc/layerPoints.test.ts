import { describe, expect, test } from 'bun:test';
import { BAND_CALM, BAND_RISK, SIGNED_DOWN, SIGNED_UP, VOLUME_ALPHA, withAlpha } from '../../chart/palette';
import { aggregate, aggregateBars, isWeekend } from '../../chart/core';
import { attackDefenseSeries } from '../../../shared/indicators/attackDefense';
import { canAddIndicator, canOwnDrawings, normalBand, type ChartDoc, type Layer, type Pane } from './chartDoc';
import {
  allSevenDay,
  positiveScale,
  computeLayerData,
  expandIndicators,
  layerMarks,
  layerRequest,
  layerRequests,
  markerHost,
  plotDisplay,
  plotSpecOf,
  type LayerData,
} from './layerPoints';
import { layerLabel } from './layerLabel';
import { requestKey } from './useSeriesData';

function pane(layers: Partial<Layer>[], expandVisibleTo?: [number, number]): Pane {
  return {
    id: 'p1',
    stretch: 1,
    scales: [{ id: 'right', side: 'right', ...(expandVisibleTo && { expandVisibleTo }) }],
    layers: layers.map((l, i) => ({ id: `l${i + 1}`, series: 'x', scale: 'right', color: '#111111', ...l })),
  };
}
const data: Record<string, LayerData> = {
  l1: { display: [{ time: '2026-01-02', value: 5 }] },
  l2: { display: [{ time: '2026-01-02', value: -1 }] },
};

test('positiveScale:指标图层看子线算出来的值(MACD 柱有负值就不能对数),不看源序列', () => {
  const macd = pane([{ series: 'SPY', indicator: { id: 'macd' } }]);
  const d = {
    l1: { display: [{ time: '2026-01-02', value: 700 }] },
    'l1#hist': { display: [{ time: '2026-01-02', value: -3 }] },
  };
  expect(positiveScale(macd, 'right', d)).toBe(false);
  const ok = { ...d, 'l1#hist': { display: [{ time: '2026-01-02', value: 3 }] } };
  expect(positiveScale(macd, 'right', ok)).toBe(true);
});

test('positiveScale:隐藏的线不挡;被叠加的 A 隐藏了照样挡;下限框撑到 ≤0 也不行', () => {
  expect(positiveScale(pane([{}, {}]), 'right', data)).toBe(false);
  expect(positiveScale(pane([{}, { hidden: true }]), 'right', data)).toBe(true);
  const fit = { target: 'l2', start: '2026-01-01', end: '2026-02-01', alpha: 0, beta: 1, r: 1 };
  expect(positiveScale(pane([{ fit }, { hidden: true }]), 'right', data)).toBe(false);
  expect(positiveScale(pane([{}], [0, 20]), 'right', data)).toBe(false);
  expect(positiveScale(pane([{}], [1, 20]), 'right', data)).toBe(true);
});

test('computeLayerData:事件竖线裁到其它线最早的起点,不把时间轴往左撑', () => {
  const doc = {
    v: 1 as const,
    panes: [pane([{ series: 'spx' }, { series: 'coreCpiRelease', render: { kind: 'events' } }])],
  };
  const pt = (time: string) => ({ time, value: 1 });
  const points = {
    spx: [pt('2020-03-02'), pt('2020-04-01')],
    'coreCpiRelease#d': [pt('2019-12-11'), pt('2020-03-11'), pt('2020-04-10')],
  };
  const out = computeLayerData(doc, points, '1D');
  expect(out.l2.display.map((p) => p.time)).toEqual(['2020-03-11', '2020-04-10']);
  expect(out.l1.display.length).toBe(2);
  // 数据没变时再算一遍(文档改了别的,比如颜色):裁剪结果是同一个数组,渲染层不重灌
  const again = computeLayerData({ ...doc }, points, '1D');
  expect(again.l2.display).toBe(out.l2.display);
});

test('computeLayerData:竖线按本格裁,别格的长历史线不让短历史那格在没数据处画满竖线', () => {
  const pt = (time: string) => ({ time, value: 1 });
  const long = { ...pane([{ series: 'spx' }]), id: 'p1' };
  const short = {
    ...pane([{ series: 'vix' }, { series: 'coreCpiRelease', render: { kind: 'events' } }]),
    id: 'p2',
    layers: [
      { id: 'l2', series: 'vix', scale: 'right', color: '#111111' },
      { id: 'l3', series: 'coreCpiRelease', scale: 'right', color: '#111111', render: { kind: 'events' as const } },
    ],
  };
  const points = {
    spx: [pt('2018-01-02'), pt('2022-06-01')],
    vix: [pt('2022-03-01'), pt('2022-06-01')],
    'coreCpiRelease#d': [pt('2019-12-11'), pt('2022-04-12')],
  };
  const out = computeLayerData({ v: 1, panes: [long, short] }, points, '1D');
  expect(out.l3.display.map((p) => p.time)).toEqual(['2022-04-12']);
});

describe('layerMarks', () => {
  const base = { id: 'l1', series: 'x', scale: 'right', color: '#111111' };
  // 21 个点 −5 … +5:P5 = −4.5、P95 = 4.5(与常态带 ±2 区分得开)
  const pts = Array.from({ length: 21 }, (_, i) => ({
    time: `2021-01-${String(i + 1).padStart(2, '0')}`,
    value: (i - 10) * 0.5,
  }));

  test('基线和参考线照画;没配分位不出背景带', () => {
    const m = layerMarks(
      { ...base, render: { kind: 'line', baseline: 0 }, refLines: [{ price: 13, title: '警戒' }] },
      pts,
    );
    expect(m.lines).toEqual([
      { price: 0, title: '0' },
      { price: 13, title: '警戒' },
    ]);
    expect(m.band).toBeNull();
  });

  test('只配分位:画 P5 / P95;没给 riskTail 不染背景', () => {
    const m = layerMarks({ ...base, percentile: {} }, pts);
    expect(m.lines).toEqual([
      { price: -4.5, title: 'P5' },
      { price: 4.5, title: 'P95' },
    ]);
    expect(m.band).toBeNull();
  });

  test('分位 + 参考线:线用参考线、不画 P5 / P95,背景照样按分位染(风险端红)', () => {
    const m = layerMarks({ ...base, refLines: normalBand(-2, 2), percentile: { riskTail: 'low' } }, pts);
    expect(m.lines).toEqual(normalBand(-2, 2));
    expect(m.band?.[0]).toMatchObject({ value: 1, color: BAND_RISK }); // 最低值 < P5,低端 = 风险
    expect(m.band?.[20]).toMatchObject({ value: 1, color: BAND_CALM });
    expect(m.band?.[10]).toMatchObject({ value: 1, color: 'rgba(0,0,0,0)' }); // 段内透明
    expect(m.band?.length).toBe(21); // 每个点都有,段外透明
  });

  test('since:只用这天起的点算阈值;比的是平移前的日期;筛空了不画分位线(不出 NaN)', () => {
    const m = layerMarks({ ...base, percentile: { since: '2021-01-11' } }, pts);
    expect(m.lines[0]).toEqual({ price: 0.25, title: 'P5' }); // 0 … 5 共 11 点,P5 = 0.25
    expect(m.window).toHaveLength(11); // 图例的分位排名徽标按同一段排
    // 往右平移 5 个交易日:画在图上的 01-18 原本是 01-11,窗口按原日期从 01-11 起 = 图上 01-18 起,样本更靠后、P5 更高
    const shifted = layerMarks({ ...base, shift: 5, percentile: { since: '2021-01-11' } }, pts);
    expect(shifted.lines[0].price).toBeGreaterThan(0.25);
    const empty = layerMarks({ ...base, percentile: { since: '2030-01-01' }, refLines: normalBand(-2, 2) }, pts);
    expect(empty).toEqual({ lines: normalBand(-2, 2), band: null, window: [] });
  });

  test('符号柱恒有 0 线(同固定面板);同一图层 + 同一份点只算一次', () => {
    const signed = { ...base, render: { kind: 'signed' as const } };
    expect(layerMarks(signed, pts).lines).toEqual([{ price: 0, title: '0' }]);
    expect(layerMarks(signed, pts)).toBe(layerMarks(signed, pts));
  });
});

test('computeLayerData:背景色带只在日线画;竖线周 / 月线按期取最大值(这一期出现过就标),不按期末一天', () => {
  const flags = ['2026-10-01', '2026-10-20', '2026-10-21', '2026-10-30'].map((time, i) => ({
    time,
    value: i < 2 ? 1 : 0,
  }));
  const bg = { v: 1 as const, panes: [pane([{ series: 'oilRollBrentWti', render: { kind: 'background' } }])] };
  expect(computeLayerData(bg, { 'oilRollBrentWti#d': flags }, '1M').l1.display).toEqual([]);
  expect(computeLayerData(bg, { 'oilRollBrentWti#d': flags }, '1D').l1.display).toEqual(flags);

  // 10 月:20 号(含)之前是 1、之后是 0 —— 月末那天是 0,按期末取会整月漏掉
  const ev = { v: 1 as const, panes: [pane([{ series: 'coreCpiRelease', render: { kind: 'events' } }])] };
  expect(computeLayerData(ev, { 'coreCpiRelease#d': flags }, '1M').l1.display).toEqual([
    { time: '2026-10-01', value: 1 },
  ]);
});

test('computeLayerData:成交量柱总带周末取数,周 / 月按期求和;和工作日序列同图时日线去掉周末', () => {
  // 2026-11-13 周五、14 周六、16 下周一
  const vol = ['2026-11-13', '2026-11-14', '2026-11-16'].map((time, i) => ({ time, value: i + 1 }));
  const doc = {
    v: 1 as const,
    panes: [pane([{ series: 'btcVolume', render: { kind: 'volume' } }, { series: 'spx' }])],
  };
  const volLayer = doc.panes[0].layers[0];
  expect(layerRequest(volLayer, false).weekends).toBe(true);
  const pts = { [requestKey(layerRequest(volLayer, false))]: vol };

  expect(computeLayerData(doc, pts, '1W').l1.display).toEqual([
    { time: '2026-11-09', value: 3 },
    { time: '2026-11-16', value: 3 },
  ]);
  expect(computeLayerData(doc, pts, '1D').l1.display.map((p) => p.time)).toEqual(['2026-11-13', '2026-11-16']);
});

test('computeLayerData:成交量柱按同图蜡烛的涨跌上色(收 ≥ 开为涨),没有 K 线的那天不带色', () => {
  const vol = ['2026-11-12', '2026-11-13', '2026-11-16'].map((time) => ({ time, value: 1 }));
  const doc = {
    v: 1 as const,
    panes: [
      pane([
        { series: 'btc', render: { kind: 'candle' } },
        { series: 'btcVolume', render: { kind: 'volume' } },
      ]),
    ],
  };
  const [candleL, volL] = doc.panes[0].layers;
  const seven = allSevenDay(doc);
  const bars = {
    [requestKey(layerRequest(candleL, seven))]: [
      { time: '2026-11-12', open: 1, high: 2, low: 1, close: 2 },
      { time: '2026-11-13', open: 2, high: 2, low: 1, close: 1 },
    ],
  };
  const out = computeLayerData(doc, { [requestKey(layerRequest(volL, seven))]: vol }, '1D', bars).l2.display;
  expect(out.map((p) => p.color)).toEqual([
    withAlpha(SIGNED_UP, VOLUME_ALPHA),
    withAlpha(SIGNED_DOWN, VOLUME_ALPHA),
    undefined,
  ]);
});

describe('整张图都是 7×24 才保留周末', () => {
  const doc = (series: string[]) => ({
    v: 1 as const,
    panes: [
      {
        id: 'p1',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' as const }],
        layers: series.map((s, i) => ({ id: `l${i}`, series: s, scale: 'right', color: '#fff' })),
      },
    ],
  });

  test('BTC + 供应密度全是 7×24:保留;混进 VIX(工作日)就去周末;空图不算', () => {
    expect(allSevenDay(doc(['btc', 'btcSupplyDensity']))).toBe(true);
    expect(allSevenDay(doc(['btc', 'vix']))).toBe(false);
    expect(allSevenDay(doc([]))).toBe(false);
    expect(layerRequest(doc(['btc']).panes[0].layers[0], true).weekends).toBe(true);
    expect(layerRequest(doc(['btc']).panes[0].layers[0]).weekends).toBeUndefined();
  });

  test('图例名:写了 title 用 title,缺省用注册表名', () => {
    const d = doc(['vix']);
    const l = d.panes[0].layers[0];
    expect(layerLabel(d, l)).toBe('VIX');
    expect(layerLabel(d, { ...l, title: '恐慌指数' })).toBe('恐慌指数');
  });
});

describe('指标图层展开成子线', () => {
  const doc = {
    v: 1 as const,
    panes: [
      pane([
        { series: 'SPY', render: { kind: 'candle' } },
        { series: 'SPY', indicator: { id: 'rsi', inputs: { periods: [6, 12] } }, hidden: true },
      ]),
    ],
  };

  test('渲染用的文档:指标换成各条子线(颜色 / 隐藏跟着走),同一份文档只展开一次', () => {
    const view = expandIndicators(doc);
    expect(view.panes[0].layers.map((l) => [l.id, l.hidden ?? false])).toEqual([
      ['l1', false],
      ['l2#rsi6', true],
      ['l2#rsi12', true],
    ]);
    expect(expandIndicators(doc)).toBe(view);
    // RSI 30/50/70 分界线只挂在第一条子线上(挂多条会重复画)
    expect(view.panes[0].layers.map((l) => l.refLines?.map((r) => r.price))).toEqual([
      undefined,
      [30, 50, 70],
      undefined,
    ]);
    const plain = { v: 1 as const, panes: [pane([{ series: 'SPY' }])] };
    expect(expandIndicators(plain)).toBe(plain); // 没有指标就原样
  });

  test('每条子线有自己算好的点;源序列的点相同就复用结果(切显隐不重算)', () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({
      time: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      value: 100 + i,
    }));
    const out = computeLayerData(doc, { SPY: pts, 'SPY#b': pts }, '1D');
    expect(out['l2#rsi6'].display.length).toBe(pts.length - 6);
    expect(out['l2#rsi12'].display.length).toBe(pts.length - 12);
    expect(computeLayerData({ ...doc }, { SPY: pts, 'SPY#b': pts }, '1D')['l2#rsi6'].display).toBe(
      out['l2#rsi6'].display,
    );
  });

  test('同一条源上两个指标(期权页:EMA + 布林带)各缓存各的,互不顶掉', () => {
    const two = {
      v: 1 as const,
      panes: [
        pane([
          { series: 'SPY', indicator: { id: 'ema', inputs: { periods: [5] } } },
          { series: 'SPY', indicator: { id: 'bb' } },
        ]),
      ],
    };
    const pts = Array.from({ length: 60 }, (_, i) => ({
      time: `2026-0${Math.floor(i / 28) + 1}-${String((i % 28) + 1).padStart(2, '0')}`,
      value: 100 + i,
    }));
    const a = computeLayerData(two, { SPY: pts }, '1D');
    const b = computeLayerData({ ...two }, { SPY: pts }, '1D');
    expect(b['l1#ema5'].display).toBe(a['l1#ema5'].display);
    expect(b['l2#upper'].display).toBe(a['l2#upper'].display);
  });
});

describe('365 年线:整张图都是 7×24 才自动带(混了工作日序列会去掉 BTC 的周末,365 根就不是年线了)', () => {
  const titles = (doc: ChartDoc) =>
    expandIndicators(doc).panes.flatMap((p) => p.layers.filter((l) => l.id.includes('#')).map((l) => l.title));

  test('纯 BTC:默认那组带 EMA365;BTC + SPY 同图:不带', () => {
    const btcOnly = { v: 1 as const, panes: [pane([{ series: 'btc' }, { series: 'btc', indicator: { id: 'ema' } }])] };
    const mixed = {
      v: 1 as const,
      panes: [pane([{ series: 'btc' }, { series: 'SPY' }, { series: 'btc', indicator: { id: 'ema' } }])],
    };
    expect(titles(btcOnly)).toContain('EMA365');
    expect(titles(mixed)).not.toContain('EMA365');
  });
});

test('成交量指标:按 K 线的量画、涨跌上色,周线按期求和;子线挂自己的隐形轴、画成量柱;只有走 Yahoo 日线的能加(yh: 与固定 ETF)', () => {
  const doc: ChartDoc = {
    v: 1,
    panes: [
      pane([
        { series: 'yh:SPY', render: { kind: 'candle' } },
        { series: 'yh:SPY', indicator: { id: 'volume' } },
      ]),
    ],
  };
  const [, vol] = doc.panes[0].layers;
  expect(layerRequest(vol)).toMatchObject({ bars: true });
  expect(canAddIndicator(doc.panes[0].layers[0], 'volume')).toBe(true);
  expect(canAddIndicator({ ...doc.panes[0].layers[0], series: 'SPY' }, 'volume')).toBe(true);
  expect(canAddIndicator({ ...doc.panes[0].layers[0], series: 'btc' }, 'volume')).toBe(false);
  // 画线不挂成交量(它画在底部一条的隐形轴上,值和位置都不是价格)
  expect(canOwnDrawings(vol)).toBe(false);

  const child = expandIndicators(doc).panes[0].layers[1];
  expect(child).toMatchObject({ id: 'l2#vol', scale: 'l2#vol', render: { kind: 'volume' } });

  // 周一涨(量 100)、周二跌(量 50)、周三缺量:日线两根带色,缺量那根不画
  const daily = [
    { time: '2026-11-02', open: 1, high: 2, low: 1, close: 2, volume: 100 },
    { time: '2026-11-03', open: 2, high: 2, low: 1, close: 1, volume: 50 },
    { time: '2026-11-04', open: 1, high: 1, low: 1, close: 1 },
  ];
  const key = requestKey(layerRequest(vol));
  const d = computeLayerData(doc, {}, '1D', { [key]: daily });
  expect(d['l2#vol'].display).toEqual([
    { time: '2026-11-02', value: 100, color: withAlpha(SIGNED_UP, VOLUME_ALPHA) },
    { time: '2026-11-03', value: 50, color: withAlpha(SIGNED_DOWN, VOLUME_ALPHA) },
  ]);
  expect(aggregateBars(daily, '1W')[0].volume).toBe(150);
});

describe('攻防指标(序列参数 + 固定日线 + 类别背景)', () => {
  const ad = pane([{ series: 'XLP', indicator: { id: 'attackDefense' } }]);
  const doc: ChartDoc = { v: 1, panes: [ad] };
  const l = ad.layers[0];
  const days = Array.from({ length: 90 }, (_, i) =>
    new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10),
  ).filter((d) => !isWeekend(d));
  const xlp = days.map((time, i) => ({ time, value: 80 + 12 * Math.sin(i / 6) }));
  const qqq = days.map((time) => ({ time, value: 500 }));
  const [srcReq, offReq] = layerRequests(l);
  const points = { [requestKey(srcReq)]: xlp, [requestKey(offReq)]: qqq };

  test('请求:源线 + 进攻腿各一条,都取日线、同平移', () => {
    expect(layerRequests(l)).toEqual([
      { series: 'XLP', shift: 0, daily: true },
      { series: 'qqq', shift: 0, daily: true },
    ]);
    const shifted = { ...l, shift: 5, indicator: { id: 'attackDefense' as const, inputs: { off: 'SPY' } } };
    expect(layerRequests(shifted)[1]).toEqual({ series: 'SPY', shift: 5, daily: true });
    // 普通图层照旧只有一条
    expect(layerRequests({ ...l, indicator: undefined })).toEqual([layerRequest({ ...l, indicator: undefined })]);
  });

  test('展开:两条线 + 背景按类拆成 0/1 子线(细带在前、压在慢线背景上面)', () => {
    const view = expandIndicators(doc).panes[0].layers;
    expect(view.map((x) => x.id)).toEqual([
      'l1#ratio',
      'l1#ma',
      'l1#fast:0',
      'l1#fast:1',
      'l1#slow:0',
      'l1#slow:1',
      'l1#slow:2',
      'l1#slow:3',
    ]);
    expect(view[2].render).toEqual({ kind: 'background', opacity: 0.9, strip: true });
    expect(view[4].render).toEqual({ kind: 'background', opacity: 0.35 });
    // 子线带着 plot 定义:渲染层按它定线宽 / 右轴价签(比值、均线是这一格的主线:2px、带价签)
    expect(plotSpecOf(view[0])).toMatchObject({ key: 'ratio', linewidth: 2, priceLabel: true });
    expect(plotSpecOf(view[4])?.key).toBe('slow');
    expect(plotSpecOf(ad.layers[0])).toBeUndefined();
  });

  test('日线:类别子线是 0/1、同一天只有一类亮;周 / 月线:背景为空,线 = 日线结果按期取最后一天', () => {
    const daily = computeLayerData(doc, points, '1D');
    expect(daily['l1#ratio'].display).toHaveLength(days.length);
    const lit = (id: string) => daily[id].display.filter((p) => p.value === 1).map((p) => p.time);
    const slow = ['l1#slow:0', 'l1#slow:1', 'l1#slow:2', 'l1#slow:3'].flatMap(lit);
    expect(slow.length).toBeGreaterThan(0);
    expect(new Set(slow).size).toBe(slow.length);
    // 值域只能是 0/1:背景按「非 0 就染色」画,错出个 2 会多染
    const classIds = Object.keys(daily).filter((id) => id.includes(':'));
    expect(classIds).toHaveLength(6);
    classIds.forEach((id) => {
      expect(daily[id].display.every((p) => p.value === 0 || p.value === 1)).toBe(true);
    });
    // 六条子线亮的日子与服务端算法(shared/indicators/attackDefense)逐条相同
    const ref = attackDefenseSeries(
      xlp.map((p) => ({ date: p.time, value: p.value })),
      qqq.map((p) => ({ date: p.time, value: p.value })),
    );
    const onDays = (rows: { date: string; value: number }[]) => rows.filter((r) => r.value === 1).map((r) => r.date);
    expect(lit('l1#fast:0')).toEqual(onDays(ref.fastDefense));
    expect(lit('l1#fast:1')).toEqual(onDays(ref.fastOffense));
    expect(lit('l1#slow:0')).toEqual(onDays(ref.zigDefense));
    expect(lit('l1#slow:1')).toEqual(onDays(ref.zigOffense));
    expect(lit('l1#slow:2')).toEqual(onDays(ref.zigDefensePending));
    expect(lit('l1#slow:3')).toEqual(onDays(ref.zigOffensePending));

    // 逐点比整条:日期键是周 / 月键、值是该期最后一天的(均线也是日线 20 日均线取末值,不是 20 周均线)
    (['1W', '1M'] as const).forEach((iv) => {
      const agg = computeLayerData(doc, points, iv);
      expect(agg['l1#slow:0'].display).toEqual([]);
      expect(agg['l1#fast:0'].display).toEqual([]);
      expect(agg['l1#ratio'].display).toEqual(aggregate(daily['l1#ratio'].display, iv));
      expect(agg['l1#ma'].display).toEqual(aggregate(daily['l1#ma'].display, iv));
      expect(agg['l1#ma'].display.length).toBeGreaterThan(1);
      // 图层本身这一项(图例兜底、末日比较用)也是周期键,不能留着日线日期
      expect(agg.l1.display).toEqual(aggregate(xlp, iv));
    });
  });

  test('同一份数据重算两次,子线拿到同一个数组(渲染层按引用判断,不白灌)', () => {
    const a = computeLayerData(doc, points, '1W');
    const b = computeLayerData({ ...doc }, points, '1W');
    expect(b['l1#ratio'].display).toBe(a['l1#ratio'].display);
    const c = computeLayerData(doc, points, '1D');
    const d = computeLayerData({ ...doc }, points, '1D');
    expect(d['l1#slow:0'].display).toBe(c['l1#slow:0'].display);
  });

  test('源线数组不变时,换了进攻腿的数组或改了参数都要重算', () => {
    const base = computeLayerData(doc, points, '1D');
    // 进攻腿翻倍:比值减半
    const offDoubled = { ...points, [requestKey(offReq)]: qqq.map((p) => ({ ...p, value: p.value * 2 })) };
    const swapped = computeLayerData(doc, offDoubled, '1D');
    expect(swapped['l1#ratio'].display).not.toBe(base['l1#ratio'].display);
    expect(swapped['l1#ratio'].display[0].value).toBeCloseTo(base['l1#ratio'].display[0].value / 2, 12);
    // 均线周期 20 → 10:均线多出 10 个点
    const ma10: ChartDoc = {
      v: 1,
      panes: [{ ...ad, layers: [{ ...l, indicator: { id: 'attackDefense', inputs: { ma: 10 } } }] }],
    };
    const changed = computeLayerData(ma10, points, '1D');
    expect(changed['l1#ma'].display).toHaveLength(base['l1#ma'].display.length + 10);
  });

  test('positiveScale:类别子线的 0 不挡对数轴;图层 id 自带冒号时普通子线照查', () => {
    const d = {
      'l1#ratio': { display: [{ time: '2026-01-05', value: 0.2 }] },
      'l1#slow:0': { display: [{ time: '2026-01-05', value: 0 }] },
    };
    expect(positiveScale(ad, 'right', d)).toBe(true);
    // parseChartDoc 允许图层 id 带冒号(手写 / 导入的 JSON):只看最后一个 # 之后,l:1#hist 不是类别子线
    const colon = pane([{ id: 'l:1', series: 'SPY', indicator: { id: 'macd' } }]);
    const neg = { 'l:1#hist': { display: [{ time: '2026-01-05', value: -3 }] } };
    expect(positiveScale(colon, 'right', neg)).toBe(false);
  });

  test('hiddenPlots:藏慢线只藏它那四条背景子线,比值、均线、快线照画;整个指标藏了全藏', () => {
    const hid: ChartDoc = {
      v: 1,
      panes: [{ ...ad, layers: [{ ...l, indicator: { id: 'attackDefense', hiddenPlots: ['slow'] } }] }],
    };
    const view = expandIndicators(hid).panes[0].layers;
    expect(view.filter((x) => x.hidden).map((x) => x.id)).toEqual(['l1#slow:0', 'l1#slow:1', 'l1#slow:2', 'l1#slow:3']);
    const all: ChartDoc = { v: 1, panes: [{ ...ad, layers: [{ ...l, hidden: true }] }] };
    expect(expandIndicators(all).panes[0].layers.every((x) => x.hidden)).toBe(true);
  });

  test('分界线属于整个指标:单独藏了挂着 30/50/70 的那条 RSI,转挂到第一条可见的线上', () => {
    const rsi = (hiddenPlots?: string[]): ChartDoc => ({
      v: 1,
      panes: [pane([{ series: 'SPY', indicator: { id: 'rsi', ...(hiddenPlots && { hiddenPlots }) } }])],
    });
    const levels = (doc: ChartDoc) =>
      expandIndicators(doc).panes[0].layers.map((x) => [x.id, x.refLines?.map((r) => r.price) ?? null]);
    expect(levels(rsi())).toEqual([
      ['l1#rsi6', [30, 50, 70]],
      ['l1#rsi12', null],
      ['l1#rsi24', null],
    ]);
    expect(levels(rsi(['rsi6']))).toEqual([
      ['l1#rsi6', null],
      ['l1#rsi12', [30, 50, 70]],
      ['l1#rsi24', null],
    ]);
  });

  test('allSevenDay:序列参数也算进来(声明 legsOffAxis 的除外)', () => {
    const btc = pane([{ series: 'btc', indicator: { id: 'attackDefense', inputs: { off: 'btc' } } }]);
    expect(allSevenDay({ v: 1, panes: [btc] })).toBe(true);
    const mixed = pane([{ series: 'btc', indicator: { id: 'attackDefense' } }]);
    expect(allSevenDay({ v: 1, panes: [mixed] })).toBe(false);
    // BTC 周期的腿(准备金等)只参与计算,不让整张图去周末
    const cycle = pane([{ series: 'btc', indicator: { id: 'btcCycle' } }]);
    expect(allSevenDay({ v: 1, panes: [cycle] })).toBe(true);
  });
});

describe('轮动阶段(箭头标记子线)', () => {
  const rp = pane([{ series: 'qqq', indicator: { id: 'rotationPhase' } }]);
  const doc: ChartDoc = { v: 1, panes: [rp] };

  test('展开:箭头子线是 markers 画法(形状 / 文字跟着),背景照旧拆类', () => {
    const view = expandIndicators(doc).panes[0].layers;
    expect(view.find((x) => x.id === 'l1#label')?.render).toMatchObject({ kind: 'markers', shape: 'down' });
    expect(view.find((x) => x.id === 'l1#action')?.render).toEqual({
      kind: 'markers',
      shape: 'up',
      text: { '1': '确认' },
    });
    expect(view.filter((x) => x.id.startsWith('l1#now:')).map((x) => x.render?.kind)).toEqual([
      'background',
      'background',
      'background',
    ]);
    expect(view.map((x) => x.id)).toContain('l1#finalKill:0');
  });

  test('请求:源线 + XLP / VIX / HY / COR1M 四条序列参数,都取日线', () => {
    expect(layerRequests(rp.layers[0]).map((r) => [r.series, r.daily])).toEqual([
      ['qqq', true],
      ['XLP', true],
      ['vix', true],
      ['hyOas', true],
      ['cor1m', true],
    ]);
  });
});

test('plotDisplay:箭头在周 / 月线按期取最大(同一周先 4 后 1 留 4),日线原样;线按期取末值', () => {
  const marker = { key: 'm', title: '', color: '#000000', kind: 'markers' as const, shape: 'down' as const };
  const line = { key: 'x', title: '', color: '#000000', kind: 'line' as const };
  // 2026-01-05 周一、01-07 周三;02-03 是下个月
  const pts = [
    { time: '2026-01-05', value: 4 },
    { time: '2026-01-07', value: 1 },
    { time: '2026-02-03', value: 2 },
  ];
  expect(plotDisplay(marker, pts, '1D', true)).toBe(pts);
  expect(plotDisplay(marker, pts, '1W', true).map((p) => p.value)).toEqual([4, 2]);
  expect(plotDisplay(marker, pts, '1M', true).map((p) => p.value)).toEqual([4, 2]);
  expect(plotDisplay(line, pts, '1W', true).map((p) => p.value)).toEqual([1, 2]);
  expect(plotDisplay(line, pts, '1W', false)).toBe(pts);
});

test('markerHost:箭头挂在 K 线上;没有 K 线挂第一条普通线;不挂指标子线(成交量在隐形轴上,箭头会挤到格子底部)', () => {
  const ema = expandIndicators({ v: 1, panes: [pane([{ series: 'qqq', indicator: { id: 'ema' } }])] }).panes[0].layers;
  const vol = { id: 'v#vol', series: 'qqq', scale: 'v#vol', color: '#000000', render: { kind: 'volume' as const } };
  const candle = { id: 'c', series: 'qqq', scale: 'right', color: '#000000', render: { kind: 'candle' as const } };
  const line = { id: 'x', series: 'XLP', scale: 'left', color: '#000000' };
  const arrow = {
    id: 'm',
    series: 'qqq',
    scale: 'right',
    color: '#000000',
    render: { kind: 'markers' as const, shape: 'up' as const },
  };
  // 编辑器里把 EMA、成交量拖到蜡烛前面
  expect(markerHost([arrow, vol, ...ema, line, candle])?.id).toBe('c');
  expect(markerHost([arrow, vol, ...ema, line])?.id).toBe('x');
  // 只有指标子线的格子:兜底挂第一条非标记、非成交量的
  expect(markerHost([arrow, vol, ...ema])?.id).toBe(ema[0].id);
  expect(markerHost([arrow])).toBeUndefined();
});
