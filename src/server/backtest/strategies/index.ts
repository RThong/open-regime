// 策略注册表:回测只跑登记在这里的策略(命令行 bun run backtest <id>)
import { BTC_CYCLE_STRATEGY } from './btcCycle';
import { LIQ_STATE } from './liqState';
import type { AnyStrategy } from './types';
import { VIX_TERM } from './vixTerm';

export const STRATEGIES: Record<string, AnyStrategy> = {
  [VIX_TERM.id]: VIX_TERM,
  [BTC_CYCLE_STRATEGY.id]: BTC_CYCLE_STRATEGY,
  [LIQ_STATE.id]: LIQ_STATE,
};
