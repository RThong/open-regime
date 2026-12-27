// 债市营业日推算(策略登记「可得日」用)。纯函数。
import { isBondHoliday } from '../../../shared/calc/bondHolidays';

export function addDays(d: string, n: number) {
  return new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
}

/** 当天是债市营业日就是当天,否则顺延 */
export function onOrNextBizDay(d: string): string {
  return new Date(d).getUTCDay() % 6 === 0 || isBondHoliday(d) ? onOrNextBizDay(addDays(d, 1)) : d;
}

/** 下一个债市营业日(SOFR 次营业日早上发) */
export function nextBizDay(d: string): string {
  return onOrNextBizDay(addDays(d, 1));
}
