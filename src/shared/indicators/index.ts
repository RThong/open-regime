// 指标(同 TradingView 的内置指标 / Pine 脚本):纯计算,只依赖数据和参数,不碰页面、图表库、数据库。
// 一个指标一个文件(定义 + 必要时它自己的算法),这里汇总成表并给参数工具。ChartDoc 里只存 id + 参数,计算不进 JSON。
// 输入是一条序列画在图上的点(当收盘价用),所以对任何线都能算;按图上的点算 = 周线就用周 K 算(同 TradingView)。
// 口径:ema / bollinger / macd / rsi 已与 moomoo 逐位对账(见 ./ta)。前端在 web/chart、web/views/chartDoc 里画,
// 服务端报警 / 回测也能直接用同一份定义
import { ATTACK_DEFENSE } from './attackDefense';
import { BB } from './bb';
import { BTC_CYCLE, BTC_CYCLE_SCORE } from './btcCycle';
import { EMA, YEAR_EMA } from './ema';
import { LIQ_G, LIQ_NET, LIQ_P, LIQ_Q } from './liquidityMarginal';
import { MACD } from './macd';
import { ROTATION_PHASE } from './rotationPhase';
import { RSI } from './rsi';
import { list, type BarsDef, type CloseDef, type InputSpec, type Inputs } from './types';
import { VOLUME } from './volume';

export type {
  Bar,
  IndicatorCtx,
  InputSpec,
  Inputs,
  InputValue,
  LinePoint,
  PlotClass,
  PlotPoint,
  PlotSpec,
} from './types';

export type IndicatorId =
  | 'ema'
  | 'bb'
  | 'macd'
  | 'rsi'
  | 'volume'
  | 'attackDefense'
  | 'rotationPhase'
  | 'liqQ'
  | 'liqG'
  | 'liqP'
  | 'liqNet'
  | 'btcCycle'
  | 'btcCycleScore';
/**
 * 编辑器「加指标」菜单列的(JSON 校验认 INDICATORS 的全部键)。攻防不进:快线按均线 ×(1 ± 带宽)判、ZigZag 按百分比反转,
 * 都要比值为正;对穿 0 的线(VRP、利差)加会出假信号。轮动阶段也不进:规则围着 QQQ / VIX / HY 写死,加在别的线上没意义。
 * 流动性边际三维(liqQ / liqG / liqP / liqNet)、BTC 周期(btcCycle / btcCycleScore)同理,腿和规则都写死。都只在固定面板用,「在编辑器中打开」后照样能改参数
 */
export const INDICATOR_IDS: readonly IndicatorId[] = ['ema', 'bb', 'macd', 'rsi', 'volume'];

export const INDICATORS: Record<Exclude<IndicatorId, 'volume'>, CloseDef> & Record<'volume', BarsDef> = {
  ema: EMA,
  bb: BB,
  macd: MACD,
  rsi: RSI,
  attackDefense: ATTACK_DEFENSE,
  rotationPhase: ROTATION_PHASE,
  liqQ: LIQ_Q,
  liqG: LIQ_G,
  liqP: LIQ_P,
  liqNet: LIQ_NET,
  btcCycle: BTC_CYCLE,
  btcCycleScore: BTC_CYCLE_SCORE,
  volume: VOLUME,
};

/**
 * 实际用的参数:schema 的缺省值,写了的覆盖。
 * 7×24 资产(BTC,一年 365 天都在交易)的 EMA 默认那组再带一条 365 年线(美股一年 ~252 根,365 根没意义);
 * 自定义了周期就不自动加(用户定):要年线就自己写上 365
 */
export function inputsOf(id: IndicatorId, overrides: Inputs = {}, sevenDay = false): Inputs {
  const spec = INDICATORS[id].inputs ?? {};
  const out: Inputs = Object.fromEntries(Object.entries(spec).map(([k, s]) => [k, overrides[k] ?? s.default]));

  return id === 'ema' && sevenDay && overrides.periods === undefined
    ? { ...out, periods: [...list(out, 'periods'), YEAR_EMA] }
    : out;
}

/** 序列参数:[参数名, 注册表 id],按 schema 的顺序(取数请求与 ctx.series 都按它对) */
export function seriesInputs(id: IndicatorId, overrides: Inputs = {}): [string, string][] {
  const spec = INDICATORS[id].inputs ?? {};
  const values = inputsOf(id, overrides);
  return Object.keys(spec)
    .filter((k) => spec[k].kind === 'series')
    .map((k) => [k, String(values[k])]);
}

/** 一个参数值合不合 schema(序列参数这里只看是非空字符串,id 格式由 chartDoc 的 isSeriesId 再判) */
export function isInputValue(spec: InputSpec, v: unknown): boolean {
  if (spec.kind === 'series') return typeof v === 'string' && v !== '';
  if (spec.kind === 'periods')
    // 1~1000 的整数,1~10 个、不重复(重复会展开出同 id 的两条子线)
    return (
      Array.isArray(v) &&
      v.length > 0 &&
      v.length <= 10 &&
      v.every((n) => Number.isInteger(n) && n >= 1 && n <= 1000) &&
      new Set(v).size === v.length
    );
  return (
    typeof v === 'number' && Number.isFinite(v) && v >= spec.min && v <= spec.max && (!spec.int || Number.isInteger(v))
  );
}

/** 输入框里打的数夹到范围内、整数参数取整(同 TV 输入框):越界不丢回默认 */
export function clampInput(spec: Extract<InputSpec, { kind: 'number' }>, n: number): number {
  return Math.min(spec.max, Math.max(spec.min, spec.int ? Math.round(n) : n));
}
