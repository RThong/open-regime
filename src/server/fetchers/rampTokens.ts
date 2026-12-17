/**
 * Ramp AI Index「Tokenomics」周度 token 支出 / 用量指数(官网图表背后的无文档接口,免 key,约 3MB 一次给全段)。
 * 样本只是接了 Ramp「AI Token Spend Management」的企业(导入 API 账单:直连 + GCP / AWS / Azure + 部分路由商),
 * Ramp 自陈不代表平台整体 AI 支出。只有指数、没有金额;按厂商分,一周 = 周六 ~ 周五,点标周五(period_end)。
 * 总量 = 各厂商指数相加:2026-12-17 对账页面「12-11 那周比 11-13 那周支出 +12.2% / 用量 +13.3%」逐位一致。
 * ⚠️ 企业新接一个供应商,Ramp 会回补那家的历史 → 整段会被改写,所以读时现拉、不落库,也不是「当时看到的值」。
 */
import { fetchWithTimeout } from './http';

const URL = 'https://ramp.com/data/ai-index/token-data/tokenVolumes';
const DAY_MS = 86_400_000;
const METRICS = { token_spend: 'spend', token_volume: 'volume' } as const;

type Row = {
  period_grain: string;
  period_start: string;
  period_end: string;
  metric_key: string;
  dimension_type: string;
  series_key: string;
  metric_value: number;
};

/** 一周:各厂商的支出 / 用量指数(厂商键 = 源的 series_key,如 openai / anthropic / google) */
export type RampTokenWeek = { date: string; spend: Record<string, number>; volume: Record<string, number> };

export function parseRampTokens(rows: Row[]): RampTokenWeek[] {
  const weeks = new Map<string, RampTokenWeek>();

  // 源新加的指标 / 频率与这两条无关,跳过不抛:抛了会让 /api/regime 永远不进缓存
  rows
    .filter((r) => r.dimension_type === 'maker' && Object.hasOwn(METRICS, r.metric_key) && r.period_grain === 'weekly')
    .forEach((r) => {
      const metric = METRICS[r.metric_key as keyof typeof METRICS];
      const start = new Date(`${r.period_start}T00:00:00Z`);
      if (start.getUTCDay() !== 6 || Date.parse(`${r.period_end}T00:00:00Z`) - start.getTime() !== 6 * DAY_MS) {
        throw new Error(`Ramp token: 不是周六 ~ 周五的一周 ${r.period_start} ~ ${r.period_end}`);
      }
      if (!Number.isFinite(r.metric_value) || r.metric_value < 0)
        throw new Error(`Ramp token: 值异常 ${r.metric_value}`);

      const week = weeks.get(r.period_end) ?? { date: r.period_end, spend: {}, volume: {} };
      if (Object.hasOwn(week[metric], r.series_key))
        throw new Error(`Ramp token: ${r.period_end} ${r.series_key} 重复`);
      week[metric][r.series_key] = r.metric_value;
      weeks.set(r.period_end, week);
    });

  const out = [...weeks.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (!out.length) throw new Error('Ramp token: 没有按厂商分的行(接口改版?)');

  // 份额要拿两大家当分子,周与周要连续(4 周均线按点数取窗)—— 缺了就是源出了问题,整条抛。
  // 例外:最新一周可能只发了一半(支出先上、用量后上),丢掉等下一轮,别为它拖住缓存
  const complete = (w: RampTokenWeek) =>
    ['openai', 'anthropic'].every((k) => Object.hasOwn(w.spend, k) && Object.hasOwn(w.volume, k));
  if (out.length > 1 && !complete(out[out.length - 1])) out.pop();

  out.forEach((w, i) => {
    if (!complete(w)) throw new Error(`Ramp token: ${w.date} 缺 OpenAI / Anthropic`);
    if (i > 0 && Date.parse(w.date) - Date.parse(out[i - 1].date) !== 7 * DAY_MS) {
      throw new Error(`Ramp token: ${out[i - 1].date} 到 ${w.date} 中间缺周`);
    }
  });

  return out;
}

export async function fetchRampTokens(): Promise<RampTokenWeek[]> {
  const res = await fetchWithTimeout(URL, undefined, 30_000);
  if (!res.ok) throw new Error(`Ramp token failed: ${res.status}`);

  return parseRampTokens((await res.json()) as Row[]);
}
