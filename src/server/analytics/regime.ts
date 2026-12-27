/**
 * regime 派生序列:多条原始序列对齐后的线性组合 / 比值。纯函数,输入按日期升序。
 *
 * 三种对齐口径,按「两腿日历是否一致」选:
 *  · 交集(subtractAt / divideAligned):只取两腿都有的日子。同期相减 / 相除的默认选择 ——
 *    一腿日历比另一腿多时(IORB 这种 7 天都有值的 FRED 序列、某腿节假日多出一行)也安全。
 *  · 锚点 + 前向填充(sumAtAnchorDates / netLiquidityWeekly / retailMargin):以低频那腿的日期为准,
 *    高频腿取 ≤ 该日的最近值。各腿频率不同、要的是「锚点那天的水位」时用。
 *  · 并集 + 前向填充(subtractAligned / sumAligned):在所有日期的并集上沿用最近值,输出从「每条都已
 *    至少有一个观测」的最早日起。⚠️ 会造出只有一腿有数的日子 —— 仅当两腿日历一致时用,否则选上面两种。
 *    唯一有意的例外:跨市场利差(美日 2Y,routes/regime 的 usjp2y)—— 一边休市时它的利率确实没变,
 *    沿用旧值是对的;改交集会删掉约一成两国节假日错开的真实交易日。
 *
 * 用法(首项减其余):subtractAligned([a, b, c]) = a − b − c。
 */
import { ema } from '../../shared/indicators/ta';

export type Point = { date: string; value: number };

/**
 * 现拉优先、库兜底:同一天两边都有取现拉的,其余取并集、升序。
 * 给「源会丢历史 / 会断供,所以 daily job 把它镜像进库」的序列用(MOVE、FRED 上只留 3 年的 ICE BofA 利差):
 * 源自愈或修订后,现拉的值自动盖掉库里的旧值,不需要删除路径。
 */
export function preferLive(live: Point[], stored: Point[]): Point[] {
  // stored 先入、live 后入:同 key 后者覆盖
  const byDate = new Map([...stored, ...live].map((p) => [p.date, p.value]));

  return [...byDate].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

/** 逐日相除 num/den(按日期 inner join,缺日或 den=0 跳过)。用于 RXM/SPX 这类同频比值。 */
export function divideAligned(num: Point[], den: Point[]): Point[] {
  const dMap = new Map(den.map((p) => [p.date, p.value]));
  return num.flatMap((p) => {
    const d = dMap.get(p.date);
    return d ? [{ date: p.date, value: p.value / d }] : [];
  });
}

/**
 * 逐日相减 a−b(按日期 inner join,任一腿缺日则该日跳过)。
 *
 * ⚠️ **同期恒等式型的相减用这个,不要用 subtractAligned。** 后者前向填充,会把「一腿有、
 * 另一腿缺」的日子配成「昨天的 a − 今天的 b」,对「同一模型切出来的两块,相加必须等于第三块」
 * 这种就是错的。(各腿频率不同、要锚点水位的组合也别用并集,见文件头的锚点口径与 netLiquidityWeekly。)
 *
 * Kim-Wright 那两条(THREEFY10 / THREEFYTP10)**目前日历一致**(2018 起各 2170 个观测,
 * 94 个缺日完全相同),所以此处两种写法当前输出相同。仍用 inner join:正确性不该依赖
 * 「两条独立发布的序列碰巧同步」这个巧合。
 */
export function subtractAt(a: Point[], b: Point[]): Point[] {
  const bMap = new Map(b.map((p) => [p.date, p.value]));

  return a.flatMap((p) => {
    const v = bMap.get(p.date);
    return v === undefined ? [] : [{ date: p.date, value: p.value - v }];
  });
}

/** 逐点乘常数 k:单位/量纲对齐用(如 RRP 十亿→百万 ×1000、柴油 $/gal→$/bbl ×42)。 */
export function scale(rows: Point[], k: number): Point[] {
  return rows.map((p) => ({ date: p.date, value: p.value * k }));
}

/**
 * 月频指数的 N 个月年化变动 %:((今 / N 个月前)^(12/N) − 1)×100。N=12 即同比,N=3 即 3 个月年化。
 *
 * ⚠️ 对照月**必须精确命中**,缺了就跳过 —— 不像 yoyPct 那样往前贴。月频序列会有真缺月
 * (2025-10 的 CPI 因停摆从未发布),往前贴就会把 4 个月的涨幅当成 3 个月年化。
 */
export function monthlyAnnualizedPct(rows: Point[], months: number): Point[] {
  const byMonth = new Map(rows.map((p) => [p.date.slice(0, 7), p.value]));
  const monthsBack = (d: string) => {
    const t = new Date(`${d.slice(0, 7)}-01T00:00:00Z`);
    t.setUTCMonth(t.getUTCMonth() - months);
    return t.toISOString().slice(0, 7);
  };

  return rows.flatMap((p) => {
    const prev = byMonth.get(monthsBack(p.date));
    return prev ? [{ date: p.date, value: ((p.value / prev) ** (12 / months) - 1) * 100 }] : [];
  });
}

/**
 * 例行发布日 → 标记点:date = 发布日,value = 该次发布那个月在 `byMonth` 里的值(当前修订后,不是首发值)。
 * 同一天发两个月(停摆后补发,如 2026-01-22 的 PCE 一次出了 10、11 月)只留较新的那个月;
 * 那个月在 byMonth 里没值 → 跳过。releases 须按所属月份升序(FRED 默认如此),发布日随之单调,故输出已升序。
 */
export function releaseMarkers(releases: { obsDate: string; releaseDate: string }[], byMonth: Point[]): Point[] {
  const monthValue = new Map(byMonth.map((p) => [p.date, p.value]));
  const byDay = new Map(
    releases.flatMap((r) => {
      const v = monthValue.get(r.obsDate);
      return v === undefined ? [] : [[r.releaseDate, v] as const];
    }),
  );

  return [...byDay].map(([date, value]) => ({ date, value }));
}

/** 日频序列的同比 %:每点对齐到约一年前(≤ 当日−1年 的最近观测),(今/去年−1)×100。
 *  头一年无对照 → 跳过;去年值为 0 → 跳过。用于把 RBOB 等价格转成可与 CPI 并读的 YoY。 */
export function yoyPct(rows: Point[]): Point[] {
  const isoMinusYear = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  const out: Point[] = [];
  let j = 0; // 指向 ≤ target 的最近一行;target 随 i 单调增,j 只前进

  for (let i = 0; i < rows.length; i++) {
    const target = isoMinusYear(rows[i].date);
    while (j + 1 < rows.length && rows[j + 1].date <= target) j++;
    if (rows[j].date <= target && rows[j].value !== 0)
      out.push({ date: rows[i].date, value: (rows[i].value / rows[j].value - 1) * 100 });
  }
  return out;
}

/**
 * 周频序列的同比 %:对比 52 周(364 天)前**同一周**,与 EIA 周报「同期」口径一致。
 * 别用 yoyPct:52 周比一年少一天,「≤ 去年同日的最近观测」恒落到 53 周前(2026-11 实测馏分油产量
 * 同比因此偏 2.6 个百分点)。去年那周缺数 → 该点跳过,不往前后贴。
 *
 * toleranceDays:日期本身会挪的周频源(JPX 信用残:周五放假提前到周四、年末记 12-30)用 —— 在 364 天前 ±N 天内
 * 找**最近**的一周(先找 0,再 −1 / +1,…)。N 要小于半周(≤ 3),否则会撞到相邻周。缺省 0 = 严格同一天(EIA)。
 */
export function yoyPctWeekly(rows: Point[], toleranceDays = 0): Point[] {
  const byDate = new Map(rows.map((p) => [p.date, p.value]));
  const offsets = [0, ...Array.from({ length: toleranceDays }, (_, i) => [-(i + 1), i + 1]).flat()];
  const shifted = (d: string, back: number) => new Date(Date.parse(d) - back * 86_400_000).toISOString().slice(0, 10);

  return rows.flatMap((p) => {
    const prev = offsets.map((o) => byDate.get(shifted(p.date, 364 + o))).find((v) => v !== undefined);
    return prev ? [{ date: p.date, value: (p.value / prev - 1) * 100 }] : [];
  });
}

/**
 * 把 daily 序列在 anchor 的每个日期上取点后相加(逐点前向填充:取 ≤ 该日的最近观测)。
 *
 * ⚠️ **刻意不把 anchor 拉成日频。** 用途是低频腿 + 高频腿拼一个复合量(季频 r* + 日频通胀远期):
 * 复合量的分辨率由低频那半决定,前向填充成日频会让它在图上看起来比实际精细。
 * 高频腿自身的日内变动不会因此丢失 —— 它在自己那一格里照常是日频线。
 *
 * anchor / daily 都要求按日期升序。daily 在某锚点日之前尚无观测 → 该点跳过。
 */
export function sumAtAnchorDates(anchor: Point[], daily: Point[]): Point[] {
  let j = -1; // 指向 ≤ 当前锚点日的最近一行;锚点日单调增,j 只前进

  return anchor.flatMap((a) => {
    while (j + 1 < daily.length && daily[j + 1].date <= a.date) j++;
    return j < 0 ? [] : [{ date: a.date, value: a.value + daily[j].value }];
  });
}

/**
 * 净流动性 = WALCL − TGA − RRP,**只在 WALCL 的周三出点**。
 *
 * WALCL / WDTGAL 都是周三时点,RRP 却是日频。用 subtractAligned 会在日期并集上前向填充,
 * 非周三的点 = 过期的周三资产负债表 − 当天 RRP:季末 RRP 单日冲高会被画成净流动性单日暴跌,
 * 而同周的 TGA 跳变要等周三才进来 —— 正是周三口径要消除的腿时点错配。
 * 故 WALCL−TGA 按日期 inner join(两腿同出自 H.4.1),RRP 取 ≤ 周三的最近值(周三逢假日也不丢那周)。
 *
 * 单位:WALCL/WDTGAL 百万美元,RRPONTSYD 十亿美元 —— 输出统一成**十亿美元**(与逆回购同格读数可直接比),
 * 百万美元那两腿 ÷1000;别把 RRP 腿当百万美元直接相减,会被缩小 1000 倍。
 */
export function netLiquidityWeekly(walcl: Point[], tga: Point[], rrpBillions: Point[]): Point[] {
  return sumAtAnchorDates(scale(subtractAt(walcl, tga), 0.001), scale(rrpBillions, -1));
}

export function subtractAligned(series: Point[][]): Point[] {
  const maps = series.map((s) => new Map(s.map((p) => [p.date, p.value])));
  const dates = [...new Set(series.flatMap((s) => s.map((p) => p.date)))].sort();
  const last: Array<number | null> = series.map(() => null);

  const out: Point[] = [];
  for (const date of dates) {
    // 有新值就更新,否则沿用上次(前向填充)。
    maps.forEach((m, i) => {
      const v = m.get(date);
      if (v !== undefined) last[i] = v;
    });
    // 任一分量还没出现过 → 跳过该日,直到所有分量都有值。
    if (last.every((v) => v !== null)) {
      const [head, ...rest] = last as number[];
      out.push({ date, value: head - rest.reduce((a, b) => a + b, 0) });
    }
  }
  return out;
}

/** 逐点相加(前向填充对齐,口径同 subtractAligned)。首项 + 其余项。 */
export function sumAligned(series: Point[][]): Point[] {
  const [head, ...rest] = series;
  return subtractAligned([head, ...rest.map((s) => scale(s, -1))]);
}

/** n 点滚动均值(按点数不按日历天,输入需逐日连续)。前 n−1 点窗口不足,不输出。 */
export function rollingMean(points: Point[], n: number): Point[] {
  return points.slice(n - 1).map((p, i) => ({
    date: p.date,
    value: points.slice(i, i + n).reduce((s, x) => s + x.value, 0) / n,
  }));
}

/**
 * 回撤(百分点)= (1 − 收盘 / 过去 n 根含当日的最高收盘) × 100。窗口按点数(交易日),不足 n 根用已有的。
 * ponytail: 逐点 O(n) 回看,全序列 O(N·n)(5000 点 × 252 ≈ 百万次,毫秒级);要更快换单调队列。
 */
export function drawdownPct(points: Point[], n = 252): Point[] {
  return points.map((p, i) => {
    const peak = Math.max(...points.slice(Math.max(0, i - n + 1), i + 1).map((x) => x.value));
    return { date: p.date, value: (1 - p.value / peak) * 100 };
  });
}

/**
 * 等权回撤 − 加权回撤(百分点)。两腿先按日期内连接再各算 252 日回撤(同一指数公司、同一交易日历)。
 * 正 = 多数股票回撤比大盘深、巨头在撑指数(缩圈);付鹏 2026-10-20 微博图以 4 为临界值。
 */
export function eqwDdSpread(eqw: Point[], cap: Point[]): Point[] {
  const capAt = new Map(cap.map((p) => [p.date, p.value]));
  const joined = eqw.flatMap((p) => {
    const c = capAt.get(p.date);
    return c === undefined ? [] : [{ date: p.date, eqw: p.value, cap: c }];
  });
  const ddEqw = drawdownPct(joined.map((j) => ({ date: j.date, value: j.eqw })));
  const ddCap = drawdownPct(joined.map((j) => ({ date: j.date, value: j.cap })));

  return ddEqw.map((p, i) => ({ date: p.date, value: p.value - ddCap[i].value }));
}

/**
 * 季节性 z-score:每个点对照**往年同期**的分布,输出 (今值 − 同期均值) / 同期标准差。
 *
 * 为什么要有它:库存/开工率这类序列的绝对水位单看不携带信息 —— 柴油库存 1.05 亿桶是高是低,
 * 取决于现在是 3 月还是 9 月。「按季节性去看已经非常低」这句话,只有这条线画得出来。
 *
 * 口径(三个都是刻意的,别随手改):
 *  · **按 day-of-year ± 窗口取样,不按 week-of-year。** 周号跨年会错位(52/53 周),
 *    同一个季节位置在不同年会落到不同周号上。日序差取环形距离,跨年末年初正确。
 *  · **窗口 ±10 天 × 5 年 ≈ 15 个样本。** 严格「同一周号」每年只有 1 个点,5 年 = 5 个样本,
 *    σ 由 n=5 估出来噪声极大,z 会乱跳 —— 那不是信号。
 *  · **基准期排除当年**,只取 [y−years, y−1]。否则最新那个点参与了自己的均值,z 被系统性压小
 *    (EIA 官方的 5-year average 也是这个口径)。
 *
 * ⚠️ **这条线读的是「相对往年同期」,不是「相对历史常态」。** 5 年窗里含 2020-22 的柴油乱期,
 * 且美国炼能在那之后永久退出了一部分 —— 水位的**趋势性**下移会被算进基准,z 因此偏向 0。
 * 换句话说:z 不极端 ≠ 不紧张,可能只是「和前几年一样紧」。判紧张要配水位与裂解一起读。
 *
 * ⚠️ **σ 用样本口径 ÷(n−1),不是 ÷n。** 前者是无偏估计;÷n 会在「15 个样本估 σ 本就低估离散度」
 * 之上再叠一层可避免的低估(n=15 时 σ 偏小约 3.4%,|z| 相应偏大)。实测改过来后馏分油库存 z
 * 的 ±2 带外从 11.1% 降到 8.2% —— 剩下那截才是真胖尾与基准漂移,也就是面板文案真正要讲的东西。
 *
 * ⚠️ **基准期按日历年筛,不按「距当前点多久」—— 这是量过之后的选择,别改。**
 * 日历年判据有个理论缺口:1 月上旬的点,其 ±10 天窗会够到前一年 12 月底的观测,那是同一个冬天、
 * 仅 5 天前,库存自相关又极强 → 会把 |z| 压小。但实测(馏分油库存 2018+ 共 453 点)把「实际相距
 * 不足半年」的样本剔掉后:点数不变,|Δz| 均值 **0.002**、最大 0.26(12/1 月的点均值 0.010),
 * 每点平均只掉 0.02 个样本,末值一模一样。代价却是要在下面并存两个判据。**买不到精度,不改。**
 *
 * 样本不足(< minSamples,且至少 2 个)或 σ 非正的点直接跳过 —— 宁可线短一截,不出不可信的 z。
 */
export function seasonalZ(
  rows: Point[],
  // ⚠️ `years` **没有默认值**:基准期年数的真源是 config 的 SEASONAL_BASELINE_YEARS
  // (它同时决定 fetcher 要多拉多少周)。这里再写一个 5 就成了第二个真源,改一处漏一处而且无声。
  { years, windowDays = 10, minSamples = 8 }: { years: number; windowDays?: number; minSamples?: number },
): Point[] {
  const DAY = 86_400_000;
  const yearOf = (d: string) => Number(d.slice(0, 4));
  const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  /**
   * 日序**归一到非闰年日历**:2/29 并入 2/28,其后各日减 1。
   *
   * 不归一的话,闰年 3/1 之后的日序整体比平年多 1,而下面的环长是固定的 365 ——
   * 跨闰年比较就会错开一天:2020-12-28 到 2021-01-02 实际隔 5 天,会被算成 4 天。
   * ±10 天的窗口下这只是让窗口一侧胖一天/瘦一天,但那是纯粹的实现瑕疵,没有任何好处。
   */
  const dayOfYear = (d: string) => {
    const raw = Math.round((Date.parse(d) - Date.parse(`${d.slice(0, 4)}-01-01`)) / DAY);
    return isLeapYear(yearOf(d)) && raw >= 59 ? raw - 1 : raw;
  };
  // 环形距离:12/28 与 01/03 相差 6 天,不是 359 天。
  const seasonalGap = (a: number, b: number) => {
    const raw = Math.abs(a - b);
    return Math.min(raw, 365 - raw);
  };

  const enriched = rows.map((p) => ({ ...p, year: yearOf(p.date), doy: dayOfYear(p.date) }));

  return enriched.flatMap((p) => {
    const base = enriched
      .filter((q) => q.year >= p.year - years && q.year <= p.year - 1 && seasonalGap(q.doy, p.doy) <= windowDays)
      .map((q) => q.value);
    // 下限 2:÷(n−1) 在 n=1 时是除以 0(sd 变 NaN,而 NaN 过不了下面的 sd > 0 判断但也不该走到那);
    // 且单个样本本来就估不出离散度。调用方把 minSamples 传成 1 也不放行。
    if (base.length < Math.max(minSamples, 2)) return [];

    const mean = base.reduce((a, b) => a + b, 0) / base.length;
    const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / (base.length - 1));

    // 判 `sd > 0` 而不是 `sd !== 0`:一并挡掉 NaN(任何比较都为 false),不让 NaN/Infinity 漏进序列。
    return sd > 0 ? [{ date: p.date, value: (p.value - mean) / sd }] : [];
  });
}

/**
 * 能源派生层。**提成纯函数只为可测** —— 原本内联在 `/api/regime` 的 handler 里,
 * 而那层要跑起来得有真实网络。变异检验实测:把 crack321 的权重 1/3 改成 1/2、把收率的分子分母
 * 互换、把「先算 z 再裁」的顺序颠倒、把缺腿短路掉,全套测试**一条都不 fail**。
 * 这几个都是改错了也不报错、只让图默默变成另一个量的地方,不该靠「没人动它」来保证。
 *
 * 缺腿一律返回 undefined(由调用方 `put` 归入 unavailable),不出半对的数。
 */
/** 裂解只用到这三条腿 —— Brent 不进裂解(它和 WTI 的差价是另一格),别为了「凑齐油品」把它塞进来。 */
export type CrackLegs = { wti: Point[] | null; diesel: Point[] | null; rbob: Point[] | null };

/** ULSD / RBOB 报价是 $/gal,裂解要 $/bbl → ×42(1 桶 = 42 加仑)。 */
const GAL_PER_BBL = 42;

export function oilCracks({ wti, diesel, rbob }: CrackLegs): {
  dieselCrack?: Point[];
  rbobCrack?: Point[];
  crack321?: Point[];
} {
  // 只取两腿都有的日子(subtractAt):产品腿偶有 WTI 不开的日子(2023-11-23 感恩节 HO / RB 有行、CL 无),
  // 前向填充会造出「当天产品 − 昨天原油」的假点,还会把这个非交易日塞进前端推 WTI 到期日用的日历
  const dieselCrack = diesel && wti ? subtractAt(scale(diesel, GAL_PER_BBL), wti) : null;
  const rbobCrack = rbob && wti ? subtractAt(scale(rbob, GAL_PER_BBL), wti) : null;
  // 3-2-1:3 桶原油 → 2 汽油 + 1 馏分。写成两条单品裂解的加权平均,省掉重复表达 ×42 与权重。
  const crack321 = rbobCrack && dieselCrack ? scale(sumAligned([scale(rbobCrack, 2), dieselCrack]), 1 / 3) : null;

  return { dieselCrack: dieselCrack ?? undefined, rbobCrack: rbobCrack ?? undefined, crack321: crack321 ?? undefined };
}

/**
 * 零售加价 = 零售泵价 − 同口径批发期货,$/gal(两腿同单位,**不 ×42** —— 裂解那几条才换桶)。
 *
 * ⚠️ **必须锚在零售那一侧的日期上。** 零售是 EIA 周一调查、批发是日频期货:反过来锚在日频腿上
 * (或前向填充成日频)会让这条线每天都动,而动的全是批发腿 —— 一个「零售加价日频变动」的假象,
 * 恰好把这条线唯一想测的东西(零售端调价比批发慢)洗掉。锚在周一 = 每周一个点,取当日或之前
 * 最近一个批发收盘(周一休市就取上周五,正是那天的批发参照)。
 *
 * 复用 `sumAtAnchorDates`(它做的就是「锚点日 + 高频腿前向填充」),减号靠 ×(−1) 表达。
 */
export function retailMargin(retail: Point[] | null, wholesale: Point[] | null): Point[] | undefined {
  if (!retail?.length || !wholesale?.length) return undefined;

  return sumAtAnchorDates(retail, scale(wholesale, -1));
}

/**
 * 馏分油收率 = 馏分油产量 / 炼厂加工量 × 100 (%)。分子分母别写反 —— 写反了值仍在合理量级
 * (约 3.3 而不是 30),图上只是"换了个单位",肉眼看不出。
 */
export function distillateYield(distProd: Point[] | null, crudeRuns: Point[] | null): Point[] | undefined {
  return distProd && crudeRuns ? scale(divideAligned(distProd, crudeRuns), 100) : undefined;
}

/**
 * 季节 z + 按展示起点裁剪。**顺序是要害**:多拉的那几年历史是给基准期用的,
 * 先裁再算 = 把基准期一起砍掉,四条 z 会悄悄从 (起点 + years) 才开始,而且不报错。
 */
export function seasonalZFrom(rows: Point[] | null, opts: { years: number; from: string }): Point[] | undefined {
  if (!rows) return undefined;

  return seasonalZ(rows, { years: opts.years }).filter((p) => p.date >= opts.from);
}

/**
 * 涨跌线:每天(上涨 − 下跌)家数从第一天起累加。WSJ 只给当天值(daily 的 breadth 分组从 2026-11 起存),
 * 绝对值取决于从哪天开始存、没有意义,只看形状与高点先后;漏存的那天就少加一天的净差。
 */
export function adLine(adv: Point[], dec: Point[]): Point[] {
  const decBy = new Map(dec.map((p) => [p.date, p.value]));
  let total = 0;

  return adv.flatMap((p) => {
    const d = decBy.get(p.date);
    if (d === undefined) return [];
    total += p.value - d;
    return [{ date: p.date, value: total }];
  });
}

/**
 * McClellan 振荡(比例调整版):每天净上涨比 (上涨 − 下跌) / (上涨 + 下跌) × 1000,取 19 日 EMA − 39 日 EMA
 * (α = 2/(n+1),即经典的 10% / 5% 平滑)。比例调整剥掉了成分数,纳指 101 只与标普 503 只可以放在同一把尺子上。
 * EMA 用 shared/indicators/ta 的 ema(前 n 天简单平均起算),第 39 天起出点。0 上方 = 上涨家数在加速占优。
 * 上涨 + 下跌 = 0 的日子(全平盘)跳过,不除零。
 */
export function mcclellan(adv: Point[], dec: Point[]): Point[] {
  const decBy = new Map(dec.map((p) => [p.date, p.value]));
  const ratios = adv.flatMap((p) => {
    const d = decBy.get(p.date);
    return d === undefined || p.value + d === 0
      ? []
      : [{ time: p.date, close: ((p.value - d) / (p.value + d)) * 1000 }];
  });
  const fast = new Map(ema(ratios, 19).map((p) => [p.time, p.value]));

  return ema(ratios, 39).map((slow) => ({ date: slow.time, value: fast.get(slow.time)! - slow.value }));
}

/**
 * 联储持仓(百万 → 十亿美元,三条都是周三时点,同日内连接):
 * long = 中长期国债 + MBS(QE 买的东西),total = 国债 + MBS 合计。
 * 短债单独扣掉:RMP 与 MBS 本金再投资只买短债,混进来会把补水读成 QE。
 */
export function fedHoldings(treasuries: Point[], bills: Point[], mbs: Point[]): { long: Point[]; total: Point[] } {
  const billAt = new Map(bills.map((p) => [p.date, p.value]));
  const mbsAt = new Map(mbs.map((p) => [p.date, p.value]));
  const rows = treasuries.flatMap((t) => {
    const [b, m] = [billAt.get(t.date), mbsAt.get(t.date)];
    return b === undefined || m === undefined ? [] : [{ date: t.date, long: t.value - b + m, total: t.value + m }];
  });

  return {
    long: rows.map((r) => ({ date: r.date, value: r.long / 1000 })),
    total: rows.map((r) => ({ date: r.date, value: r.total / 1000 })),
  };
}
