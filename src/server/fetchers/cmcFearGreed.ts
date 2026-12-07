/**
 * CoinMarketCap 加密恐惧贪婪指数(CMC 自家口径,0~100,日频含周末,2023-06-28 起)。
 * 走官网图表背后的无文档接口(免 key;正式 API `pro-api` 要 key),一次给全段、旧到新。
 * ⚠️ 历史点打在 D 日 UTC 0 点,带的 btcPrice 是 D 日开盘价(= D−1 收盘,对 Bitstamp 中位差 0.02%)
 * → 读的是 D−1 收盘时的情绪,改标 D−1 才和蜡烛对齐。最后一个点是盘中实时值(时间戳是抓取时刻),
 * 标当天;前一天那格要等 UTC 0 点后源补上 D 日 0 点的点才有。
 */
import { fetchWithTimeout } from './http';

export type CmcFngPoint = { date: string; value: number };

// start 早于源头起点也只回 2023-06-29 起
const START = Date.UTC(2023, 0, 1) / 1000;
const DAY = 86_400;

type Body = {
  status?: { error_code: string; error_message: string };
  data?: { dataList?: { score: number; timestamp: string }[] };
};

export function parseCmcFng(body: Body): CmcFngPoint[] {
  if (body.status?.error_code !== '0') throw new Error(`CMC F&G: ${body.status?.error_message ?? '无 status'}`);

  const pts = (body.data?.dataList ?? []).map((d) => {
    if (!Number.isInteger(d.score) || d.score < 0 || d.score > 100) throw new Error(`CMC F&G 值异常: ${d.score}`);
    const t = Number(d.timestamp);
    const at = t % DAY === 0 ? t - DAY : t;
    return { date: new Date(at * 1000).toISOString().slice(0, 10), value: d.score };
  });

  if (!pts.length) throw new Error('CMC F&G 返回为空');
  if (pts.some((p, i) => i > 0 && p.date <= pts[i - 1].date)) throw new Error('CMC F&G 日期不是严格升序');

  return pts;
}

export async function fetchCmcFearGreed(): Promise<CmcFngPoint[]> {
  const end = Math.floor(Date.now() / 1000);
  const res = await fetchWithTimeout(
    `https://api.coinmarketcap.com/data-api/v3/fear-greed/chart?start=${START}&end=${end}`,
  );
  if (!res.ok) throw new Error(`CMC F&G failed: ${res.status}`);

  return parseCmcFng((await res.json()) as Body);
}
