// 财季 → 日历季度。前后端共用(AI 买方 ROIC 合计、产业监控)。
const DAY = 86_400_000;

/** 财季期末 → 日历季度(往前挪 15 天容错:13 周财季跨过季末几天、ORCL 的 2/5/8/11 月末) */
export function calQuarter(end: string): string {
  const d = new Date(Date.parse(end) - 15 * DAY);
  return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

const QUARTER_END = ['03-31', '06-30', '09-30', '12-31'];

/** 2026Q3 → 2026-09-30 */
export function quarterEnd(q: string): string {
  return `${q.slice(0, 4)}-${QUARTER_END[Number(q[5]) - 1]}`;
}
