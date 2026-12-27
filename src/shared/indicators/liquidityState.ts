// 流动性页的两层判定:背景(联储 QE / 维持 / 缩表 + 水多 / 水少,几年一变)与边际(水温 P + 分布 G,几周到几个月)。
// 规格见 docs/liquidity-marginal-panel-handoff.md §0。只描述状态,不是买卖信号(BTC 回测见 §0.4)。
// ⚠️ BTC 周期策略用的是 liquidityMarginal 的旧净分(Q 按准备金),与这里不是同一个数:策略按旧口径回测过,别混用。
import { type GRow, LIQ, type LiqState, liquidityMarginal, type PRow, specialDays } from './liquidityMarginal';

type Point = { date: string; value: number };

export type FedMode = 'qe' | 'qt' | 'hold';

/** g.state / g.raw 只剩 紧 / 未报紧(−1 / 0):钱富余时 SOFR 天然压在 IORB 下,判松不带信息 */
export type LiqWeek = {
  /** 周三 */
  date: string;
  fed?: FedMode;
  /** 水多:QE 或 RRP 缓冲厚;水多时分布不计入 */
  rich?: boolean;
  p?: PRow;
  g?: GRow;
};

export type LiqStateInputs = {
  /** 联储中长期国债 + MBS / 国债 + MBS 合计(周三时点,十亿美元) */
  fedLong: Point[];
  fedTotal: Point[];
  rrp: Point[];
  repo: Point[];
  sofr: Point[];
  iorb: Point[];
  y1: Point[];
  y10: Point[];
};

export const BG = {
  weeks: 13,
  qe: 100, // 十亿 / 13 周:中长期国债 + MBS 增持到这么多 = QE(只买短债的 RMP 不算)
  qt: -30, // 十亿 / 13 周:国债 + MBS 合计降到这么多 = 缩表
  rrpThin: 200, // 十亿:RRP 跌破它 = 水少(暂定)
  rrpThick: 300, // 回到它以上才重新算水多:2025 年中 RRP 在 200 上下来回,单一门槛会跳
  confirm: 4, // 周:背景连续 4 周相同才切换
};
const SPIKE_DAYS = 30;
const WEEK_DAYS = 7;
const START = '2012-01-04'; // 周三;早几年起算,好让滞回和确认在 2018 前走稳

const DAY = 86_400_000;
function iso(t: number) {
  return new Date(t).toISOString().slice(0, 10);
}
function daysBefore(d: string, n: number) {
  return iso(Date.parse(d) - n * DAY);
}

/** 新值连续 n 周相同才生效;缺数据的周原样留空,不参与也不打断确认 */
function settle<T>(xs: (T | undefined)[], n: number): (T | undefined)[] {
  const acc: { cur?: T; cand?: T; run: number } = { run: 0 };
  return xs.map((x) => {
    if (x === undefined) return undefined;
    acc.run = x === acc.cand ? acc.run + 1 : 1;
    acc.cand = x;
    if (acc.cur === undefined || acc.run >= n) acc.cur = x;
    return acc.cur;
  });
}

/** 联储持仓 d(周三)那天的 13 周变化与分类。两头都要正好有数:按点数往回数,中间缺一周就成了 14 周变化 */
export function fedChange(
  x: Pick<LiqStateInputs, 'fedLong' | 'fedTotal'>,
  d: string,
): { mode: FedMode; dLong: number; dTotal: number; date: string } | undefined {
  if (!d) return undefined; // 持仓还没加载 / 拉不到时没有末日
  const from = daysBefore(d, BG.weeks * WEEK_DAYS);
  const change = (ps: Point[]) => {
    const [a, b] = [from, d].map((day) => ps.find((p) => p.date === day)?.value);
    return a === undefined || b === undefined ? undefined : b - a;
  };
  const [dLong, dTotal] = [change(x.fedLong), change(x.fedTotal)];
  if (dLong === undefined || dTotal === undefined) return undefined;

  return {
    mode: dLong >= BG.qe ? 'qe' : dTotal <= BG.qt ? 'qt' : 'hold',
    dLong,
    dTotal,
    date: d,
  };
}

/** 几条腿都有数的最后一天;有一条完全没有 = '' */
function commonEnd(...legs: Point[][]): string {
  return legs.map((ps) => ps.at(-1)?.date ?? '').sort()[0];
}

/**
 * 逐周判定,一周一行。判定周跟着水温 / 分布自己的数据走;联储持仓周四才发,一律用上一个周三的(判定时已发布),
 * 历史也这么算,免得发布后回头改写已出的那周
 */
export function liquidityState(x: LiqStateInputs): LiqWeek[] {
  // 两维各自的数据到哪天。只差几天是发布时差,等齐了再出这一周;差满一周 = 有源停更,不再等它,那一维留空
  // 回购用量在 SRF 设立前只有操作日才有数(分布那段也不看它),不能拿它的末日当断更
  const repo = (x.repo.at(-1)?.date ?? '') > LIQ.gSrf ? [x.repo] : [];
  const ends = { p: commonEnd(x.y1, x.y10), g: commonEnd(...repo, x.sofr, x.iorb) };
  const [slow, fast] = Object.values(ends).sort();
  if (!fast) return [];
  const end = slow > daysBefore(fast, WEEK_DAYS) ? slow : fast;

  const weeks = Array.from(
    { length: Math.max(0, Math.floor((Date.parse(end) - Date.parse(START)) / (WEEK_DAYS * DAY)) + 1) },
    (_, i) => daysBefore(START, -i * WEEK_DAYS),
  );
  // 借 liquidityMarginal 判 P / G:它按 reserves 的日期出行,这里只给周三日历,算出来的旧 Q 不用
  const dims = liquidityMarginal({ ...x, reserves: weeks.map((date) => ({ date, value: 0 })) });
  // 分布先并成 紧 / 未报紧 再确认:沿用三态的确认,「紧、平、松」会因平和松不同而多紧一周
  const gRaw = dims.map(({ date, g }) => (g && date <= ends.g ? (Math.min(g.raw, 0) as LiqState) : undefined));
  const gState = settle(gRaw, LIQ.confirm);
  const modes = weeks.map((d) => fedChange(x, daysBefore(d, WEEK_DAYS))?.mode);
  const fed = settle(modes, BG.confirm);
  const hold = { thick: false };
  const thick = weeks.map((d) => {
    const v = x.rrp.findLast((p) => p.date <= d && p.date > daysBefore(d, WEEK_DAYS))?.value;
    if (v === undefined) return undefined;
    hold.thick = v >= BG.rrpThick || (hold.thick && v >= BG.rrpThin);
    return hold.thick;
  });
  // 一边已够判「水多」就不等另一边;要判「水少」两边都得有数。用未确认的 modes:拿确认后的 fed 会等两遍 4 周
  const rich = settle(
    modes.map((m, i) =>
      m === 'qe' || thick[i] ? true : m === undefined || thick[i] === undefined ? undefined : false,
    ),
    BG.confirm,
  );

  return dims.map(({ date, p, g }, i) => ({
    date,
    fed: fed[i],
    rich: rich[i],
    p: date <= ends.p ? p : undefined,
    g: g && gRaw[i] !== undefined ? { ...g, raw: gRaw[i], state: gState[i]! } : undefined,
  }));
}

/** 分布对结论的贡献:水多不计入(0);该看却没数据、或不知道该不该看 = undefined */
export function gEffect(w: LiqWeek): LiqState | undefined {
  return w.rich === undefined ? undefined : w.rich ? 0 : w.g?.state;
}

export type Verdict = 'unknown' | 'split' | 'veryTight' | 'tight' | 'flat' | 'loose';

/** 边际结论。水温松、分布紧相加为 0 但不是「没事」(2025-09-17 ~ 10-08),单列为分化 */
export function verdict(w: LiqWeek): Verdict {
  const [p, g] = [w.p?.state, gEffect(w)];
  if (p === undefined || g === undefined) return 'unknown';
  if (p === 1 && g === -1) return 'split';
  return p === 1 ? 'loose' : p + g <= -2 ? 'veryTight' : p + g === -1 ? 'tight' : 'flat';
}

/** 末尾连续相同的周数(含最新一周);最新一周没有值 = 0 */
export function weeksSame(weeks: LiqWeek[], pick: (w: LiqWeek) => unknown): number {
  const cur = weeks.length ? pick(weeks[weeks.length - 1]) : undefined;
  return cur === undefined ? 0 : weeks.length - 1 - weeks.findLastIndex((w) => pick(w) !== cur);
}

/** gap = 变化落在缺数据的几周里,date 是恢复有数的那周,不是真正变的那天 */
export type LiqChange = { date: string; dim: 'p' | 'g'; from: LiqState; to: LiqState; gap: boolean };

/** 水温 / 分布每次生效转态(从早到晚)。跨过缺数据的周,和上一个有数的周比;水多期分布按 0 算 */
export function liqChanges(weeks: LiqWeek[]): LiqChange[] {
  const changesOf = (dim: LiqChange['dim'], pick: (w: LiqWeek) => LiqState | undefined) => {
    const known = weeks.flatMap((w, i) => {
      const state = pick(w);
      return state === undefined ? [] : [{ i, date: w.date, state }];
    });
    return known.flatMap(({ i, date, state }, k) => {
      const prev = known[k - 1];
      return !prev || prev.state === state ? [] : [{ date, dim, from: prev.state, to: state, gap: i - prev.i > 1 }];
    });
  };

  return [...changesOf('p', (w) => w.p?.state), ...changesOf('g', gEffect)].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

/** 近 30 天特殊日(月末 / 月初 / 15 号起头两天)的最高回购用量:分布判定剔除了这些日子,单列出来免得以为没发生过 */
export function repoSpike(repo: Point[], sofr: Point[], asOf: string): Point | undefined {
  const special = specialDays(sofr.map((p) => p.date));
  const from = daysBefore(asOf, SPIKE_DAYS);

  return repo
    .filter((p) => p.date > from && p.date <= asOf && p.date > LIQ.gSrf && p.value >= LIQ.gUse && special.has(p.date))
    .reduce<Point | undefined>((best, p) => (best && best.value >= p.value ? best : p), undefined);
}
