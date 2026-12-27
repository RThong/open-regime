// 流动性页(卡片 + 历史色带)共用的文案与配色。红绿只给边际,背景用蓝色深浅,免得把「底子」和「变化」看混。
import type { LiqState } from '../../../shared/indicators/liquidityMarginal';
import type { FedMode, LiqChange, LiqWeek } from '../../../shared/indicators/liquidityState';

export const FED_NAME: Record<FedMode, string> = { qt: '缩表', hold: '维持', qe: 'QE' };
export const FED_FILL: Record<FedMode, string> = {
  qt: 'fill-sky-500/25',
  hold: 'fill-sky-500/60',
  qe: 'fill-sky-300',
};
export const WATER_FILL = { false: 'fill-sky-500/25', true: 'fill-sky-300' };
export const DIM_NAME: Record<LiqChange['dim'], string> = { p: '水温', g: '分布' };

const P_NAME: Record<LiqState, string> = { [-1]: '紧', 0: '平', 1: '松' };
const FILL: Record<LiqState, string> = { [-1]: 'fill-red-500', 0: 'fill-neutral-800', 1: 'fill-green-600' };

export function pText(s: LiqState | undefined) {
  return s === undefined ? '无法判定' : P_NAME[s];
}

/** 分布只分 紧 / 未报紧(没有「松」) */
export function gStateText(s: LiqState | undefined) {
  return s === undefined ? '无法判定' : s === -1 ? '紧' : '未报紧';
}

export function gText(w: LiqWeek) {
  return w.rich ? '不计入' : gStateText(w.rich === undefined ? undefined : w.g?.state);
}

export function waterText(rich: boolean | undefined) {
  return rich === undefined ? '水量无法判定' : rich ? '水多' : '水少';
}

export function stateFill(s: LiqState | undefined) {
  return s === undefined ? undefined : FILL[s];
}

export function changeText({ dim, from, to, gap }: LiqChange) {
  const name = dim === 'p' ? pText : gStateText;
  return `由${name(from)}转${name(to)}${gap ? '(中间缺数据)' : ''}`;
}
