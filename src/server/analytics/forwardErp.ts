// 前瞻股权风险溢价:盈利收益率(100 ÷ 前瞻市盈率)− 10Y 国债收益率,锚在市盈率的日期上,利率取 ≤ 该日的最近值。
// 两段市盈率(美联储附表 = LSEG 口径、之后 = FactSet)口径不同,原样相接、不套系数,接缝日另给出来画竖线。
import { type Point, sumAtAnchorDates } from './regime';

export function forwardErp(pe: Point[], yield10y: Point[]): Point[] {
  const earningsYield = pe.map((p) => ({ date: p.date, value: 100 / p.value }));
  const minus = yield10y.map((p) => ({ date: p.date, value: -p.value }));
  return sumAtAnchorDates(earningsYield, minus);
}

/** 前段最后一天之后的才接:美联储发新一期后,它盖到的那几个月自动改用美联储的值 */
export function splicePe(fed: Point[], factset: Point[]): { pe: Point[]; tail: Point[]; switchAt: Point[] } {
  const last = fed.at(-1)?.date ?? '';
  const tail = factset.filter((p) => p.date > last);
  return { pe: [...fed, ...tail], tail, switchAt: tail.slice(0, 1).map((p) => ({ date: p.date, value: 1 })) };
}

/**
 * 标签日落在休市日的,挪到之前最近的交易日(源那边只能按工作日推,不知道假期)。
 * days 升序;比 days 更早或更晚的标签不动 —— 指数还没更新到那天时,不能把最新一点误当休市日往前挪。
 */
export function snapToTradingDays(points: Point[], days: string[]): Point[] {
  const [first = '', last = ''] = [days[0], days.at(-1)];
  const known = new Set(days);

  return points.map((p) =>
    known.has(p.date) || p.date < first || p.date > last ? p : { ...p, date: days.findLast((d) => d < p.date)! },
  );
}
