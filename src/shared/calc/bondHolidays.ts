/**
 * 美国债券市场休市日(SIFMA 建议全天休市 = SOFR 不发布的日子)。
 * 和纽交所不同:哥伦布日、退伍军人节债市休、股市开;耶稣受难日两边都休。
 * 2018-04 ~ 2026-12 对过 SOFR 缺值的工作日,逐日一致(见 liquidityMarginal.test)。
 * ponytail: 规则推算 + 一次性国丧日手工登记;SIFMA 临时改日(如某年耶稣受难日改提前收盘)要补进 ONE_OFF
 */

/** 临时休市(国丧日等),规则推不出来 */
const ONE_OFF = ['2018-12-05'];

function iso(y: number, m: number, d: number) {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

/** 某月第 n 个星期 wd(0 = 周日);n = −1 取最后一个 */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  if (n < 0) {
    const last = new Date(Date.UTC(y, m, 0));
    return iso(y, m, last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7));
  }
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

  return iso(y, m, 1 + ((wd - first + 7) % 7) + 7 * (n - 1));
}

/** 复活节(公历,Meeus / Jones / Butcher 算法) */
function easter(y: number): [number, number] {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const k = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;

  return [Math.floor(k / 31), (k % 31) + 1];
}

/**
 * 固定日期的节日:落周日挪到周一;落周六挪到周五,但元旦、退伍军人节落周六不补(12-31 / 11-10 照常开市)。
 * 六月节 2022 年起才休
 */
function fixed(y: number, m: number, d: number, satToFri = true): string[] {
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (wd === 6) return satToFri ? [iso(y, m, d - 1)] : [];

  return [iso(y, m, wd === 0 ? d + 1 : d)];
}

function yearHolidays(y: number): string[] {
  const [em, ed] = easter(y);

  return [
    ...fixed(y, 1, 1, false),
    nthWeekday(y, 1, 1, 3),
    nthWeekday(y, 2, 1, 3),
    iso(y, em, ed - 2),
    nthWeekday(y, 5, 1, -1),
    ...(y >= 2022 ? fixed(y, 6, 19) : []),
    ...fixed(y, 7, 4),
    nthWeekday(y, 9, 1, 1),
    nthWeekday(y, 10, 1, 2),
    ...fixed(y, 11, 11, false),
    nthWeekday(y, 11, 4, 4),
    ...fixed(y, 12, 25),
  ];
}

const cache = new Map<number, Set<string>>();

/** d(YYYY-MM-DD)是不是债市休市日(不含周末) */
export function isBondHoliday(d: string): boolean {
  const y = Number(d.slice(0, 4));
  if (!cache.has(y)) cache.set(y, new Set([...yearHolidays(y), ...ONE_OFF.filter((x) => x.startsWith(`${y}`))]));

  return cache.get(y)!.has(d);
}
