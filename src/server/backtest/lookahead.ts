// 时点校验(point-in-time):机械前视(第 t 天的决定用到 t 之后才能拿到的数据)的抽查。纯函数。
// 做法:把**原始输入**截到某天 D(按「可得日」截,不按标签日)→ 重跑策略里全部派生计算 → D 那天的决定
// 必须与全量运行的 D 那天逐位相同。截的是原始输入、不是算好的中间量或输出权重:上游先整段算好再截,泄露就看不见了。
// 能拦:用到了 D 之后的点、把发布日晚于标签日的数据提前用了(前提是 avail 写对)。
// 拦不住:源头事后修订 / 重算的历史(取到的本来就是今天的版本)、可得日本身登记错。所以报告写「未发现」,不写「无前视」。
import type { Decision } from './engine';

export type Point = { date: string; value: number };
export type Raw = Record<string, Point[]>;
/** 标签日 → 可得日(那天收盘前能拿到);没登记的序列 = 标签日当天可得 */
export type Avail = Record<string, (label: string) => string>;
export type Mismatch = { date: string; full: string; pit: string };

/** 只留可得日 ≤ cutoff 的点 */
export function truncateRaw(raw: Raw, avail: Avail, cutoff: string): Raw {
  return Object.fromEntries(
    Object.entries(raw).map(([k, pts]) => {
      const at = avail[k] ?? ((d: string) => d);
      return [k, pts.filter((p) => at(p.date) <= cutoff)];
    }),
  );
}

function key(d: Decision): string {
  return JSON.stringify([Object.entries(d.w).sort(), Object.entries(d.tags ?? {}).sort()]);
}

/**
 * 每个 cutoff(必须是全量运行的决定日):截断重跑,比 cutoff 那天的决定。
 * 截断后没有那天的决定也算不一致:「要等后面的数据才出这天」本身就是前视的典型写法
 */
export function checkPointInTime(
  decide: (raw: Raw) => Decision[],
  raw: Raw,
  avail: Avail,
  cutoffs: string[],
): { checked: number; mismatches: Mismatch[] } {
  const full = new Map(decide(raw).map((d) => [d.date, d]));
  const results = cutoffs.flatMap((c) => {
    const f = full.get(c);
    if (!f) return [];
    const p = decide(truncateRaw(raw, avail, c)).at(-1);
    return [
      { date: c, full: key(f), pit: p?.date === c ? key(p) : `截断后没有这天的决定(最后一天 ${p?.date ?? '无'})` },
    ];
  });

  return { checked: results.length, mismatches: results.filter((r) => r.full !== r.pit) };
}

/**
 * 抽查点:每次换仓那天和前一天(决定在这附近变)+ 全段等距 n 个。
 * 只是抽查:只在某一天偷看的错误可能漏掉,要逐日查用 --strict(慢)
 */
export function sampleCutoffs(decisions: Decision[], n = 40): string[] {
  const changed = decisions.flatMap((d, i) =>
    i > 0 && key(d) !== key(decisions[i - 1]) ? [decisions[i - 1].date, d.date] : [],
  );
  const step = Math.max(1, Math.floor(decisions.length / n));
  const even = decisions.filter((_, i) => i % step === 0).map((d) => d.date);

  return [...new Set([...changed, ...even, decisions.at(-1)?.date ?? ''])].filter(Boolean).sort();
}
