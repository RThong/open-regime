// 分位标记:P5 / P95 两条线 + 风险端背景带。固定面板(regime)与图表编辑器共用这一份规则,两边画出来才一致。
// P5 / P95 切点定义在报警规则表(扫描与画图同一套)
import { PCTL_HI, PCTL_LO } from '../../shared/alertRules';
import { percentile } from '../../shared/calc/stats';
import { withAlpha } from '../../shared/colors';
import { BAND_ALPHA, BAND_CALM, BAND_RISK, TRANSPARENT } from './palette';

export type MarkLine = { price: number; title: string; color?: string; tint?: 'above' | 'below' };
export type BandPoint = { time: string; value: number; color: string };

type Options = {
  /** 哪一端是风险(染红,另一端染绿);不给 = 高低哪端是风险不确定,只画线不染背景 */
  riskTail?: 'low' | 'high';
  /** 配了有绝对含义的参考线时,线用它、不画 P5 / P95(不让两套尺并存),背景照样按分位染 */
  refLines?: MarkLine[];
  /** 这个点在不在算阈值的窗口里;窗口外不染色(拿 2018 起的切点去量 1990 年代没有意义),不给 = 全染 */
  inWindow?: (time: string) => boolean;
};

/**
 * window:算阈值用的值(调用方已按 since 筛好);pts:要逐点判定染色的点。
 * window 为空(since 晚于全部数据)返回 null:算不出阈值,别画 NaN 价位的线。
 * 背景带每个点都有(段外透明,值恒为 1):各格共享时间轴按点排位,只放极端点的话段与段之间会被挤歪。
 */
export function percentileMarks(
  window: number[],
  pts: { time: string; value: number }[],
  { riskTail, refLines, inWindow }: Options,
): { lines: MarkLine[]; band: BandPoint[] | null } | null {
  if (window.length === 0) return null;

  const lo = percentile(window, PCTL_LO);
  const hi = percentile(window, PCTL_HI);
  const lines = refLines ?? [
    { price: lo, title: `P${PCTL_LO}` },
    { price: hi, title: `P${PCTL_HI}` },
  ];
  const tint = (p: { time: string; value: number }): BandPoint => {
    if (inWindow && !inWindow(p.time)) return { time: p.time, value: 1, color: TRANSPARENT };
    if (p.value < lo) return { time: p.time, value: 1, color: riskTail === 'low' ? BAND_RISK : BAND_CALM };
    if (p.value > hi) return { time: p.time, value: 1, color: riskTail === 'high' ? BAND_RISK : BAND_CALM };
    return { time: p.time, value: 1, color: TRANSPARENT };
  };

  return { lines, band: riskTail === undefined ? null : pts.map(tint) };
}

/**
 * 绝对值参考线的背景带:线带 tint 时,值落在它那一侧的日子整格高染线的颜色(没配色按 above 红 / below 绿)。
 * 同侧几条都满足取最极端那条(13% / 15% 都过了染 15% 的色)。没有一条带 tint 返回 null。
 */
export function levelBand(lines: MarkLine[], pts: { time: string; value: number }[]): BandPoint[] | null {
  const above = lines.filter((l) => l.tint === 'above').sort((a, b) => b.price - a.price);
  const below = lines.filter((l) => l.tint === 'below').sort((a, b) => a.price - b.price);
  if (!above.length && !below.length) return null;

  const fill = (l: MarkLine) => (l.color ? withAlpha(l.color, BAND_ALPHA) : l.tint === 'above' ? BAND_RISK : BAND_CALM);
  return pts.map((p) => {
    const hit = above.find((l) => p.value > l.price) ?? below.find((l) => p.value < l.price);
    return { time: p.time, value: 1, color: hit ? fill(hit) : TRANSPARENT };
  });
}
