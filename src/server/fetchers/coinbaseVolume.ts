import { fetchWithTimeout } from './http';

// BTC 现货日成交量:Coinbase Exchange 的 BTC-USD 日 K 成交量(成交了多少枚 BTC),单位**千 BTC**。
// 为什么是 Coinbase(2026-12-06 换,此前是 Binance BTCUSDT):Binance 的量跟着它自家零手续费活动走 ——
// 2022 BTCUSDT / BUSD、2023 TUSD、2023-08 ~ 2025 FDUSD 轮流零手续费,量在交易对之间搬家,单看 BTCUSDT 2023 起低估 2~3 倍,
// 各对加总又被刷量顶到 2023~2024 每天约 16 万枚、2026 活动结束后掉到 2.5 万。Coinbase 没做过这类活动,
// 在 Bitwise「Real 10」、Coin Metrics 可信成交量等各家白名单里都有。只代表美国现货一家,看的是相对放量。
// 免 key 公开端点,日本 IP 可用(2026-12-06 实测);2015-07-20 起逐日零缺口,UTC 0 点切日,读时现拉、不落库。
const URL_BASE = 'https://api.exchange.coinbase.com/products/BTC-USD/candles';
const START = Date.UTC(2015, 6, 20);
// 源单次最多回 300 根
const PAGE = 300;
const DAY_MS = 86_400_000;

export type Point = { date: string; value: number };
// [开盘时间(秒), 低, 高, 开, 收, 成交量(BTC)],源**新到旧**
type Candle = [number, number, number, number, number, number];

/**
 * 日 K → 日成交量(千 BTC),升序。只收开盘早于今天 UTC 0 点的:当天还在累计,画出来像「突然缩量」。
 * 必须从 2015-07-20 起逐日连续、最后一根正好是昨天(UTC),否则整条抛 —— 缺段 / 截短都不悄悄画。
 * 分页边界那根两页都有,按开盘时间去重(同一根两次的量不同也抛)。
 */
export function dailyVolume(rows: Candle[], now: number): Point[] {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  // 源对没有成交的区间不发 K 线(官方文档),发出来的量为 0 = 坏值
  const bad = rows.find((k) => !Number.isFinite(k[0]) || !Number.isFinite(k[5]) || k[5] <= 0);
  if (bad) throw new Error(`Coinbase K 线:坏行「${JSON.stringify(bad).slice(0, 120)}」`);

  const byOpen = new Map<number, number>();
  const clash = rows.find((k) => {
    const t = k[0] * 1000;
    const prev = byOpen.get(t);
    byOpen.set(t, k[5]);
    return prev !== undefined && prev !== k[5];
  });
  if (clash) throw new Error(`Coinbase K 线:同一天两个成交量(${new Date(clash[0] * 1000).toISOString()})`);

  const closed = [...byOpen].filter(([t]) => t < today).sort((a, b) => a[0] - b[0]);
  const gap = closed.find(([t], i) => t !== START + i * DAY_MS);
  if (!closed.length || gap) throw new Error(`Coinbase K 线:不连续(${gap ? new Date(gap[0]).toISOString() : '0 根'})`);
  if (closed[closed.length - 1][0] !== today - DAY_MS)
    throw new Error('Coinbase K 线:最后一根不是昨天(UTC),源截短或停更');

  return closed.map(([t, v]) => ({ date: new Date(t).toISOString().slice(0, 10), value: v / 1e3 }));
}

// 整次限时(同 Westmetall):串行 14 页、源挂住不回时别把 /api/regime 拖上几分钟,超时这条当拉不到
const TOTAL_TIMEOUT_MS = 30_000;

async function page(start: number, now: number, deadline: number, doFetch: typeof fetchWithTimeout): Promise<Candle[]> {
  const end = Math.min(start + (PAGE - 1) * DAY_MS, now);
  const qs = new URLSearchParams({
    granularity: '86400',
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
  });
  const left = deadline - Date.now();
  if (left <= 0) throw new Error(`Coinbase K 线:整次超过 ${TOTAL_TIMEOUT_MS / 1000} 秒`);
  const res = await doFetch(`${URL_BASE}?${qs}`, undefined, left);
  if (!res.ok) throw new Error(`Coinbase K 线 ${res.status}`);

  return (await res.json()) as Candle[];
}

/** BTC-USD 日成交量(千 BTC),2015-07-20 起、到昨天(UTC),升序。每页 300 天、约 14 页,**串行**拉(公共端点有限流),整次限时 30 秒。 */
export async function fetchBtcVolume(
  doFetch: typeof fetchWithTimeout = fetchWithTimeout,
  now: number = Date.now(),
): Promise<Point[]> {
  const starts = Array.from(
    { length: Math.ceil((now - START) / (PAGE * DAY_MS)) },
    (_, i) => START + i * PAGE * DAY_MS,
  );
  const deadline = Date.now() + TOTAL_TIMEOUT_MS;
  const rows = await starts.reduce<Promise<Candle[]>>(
    async (acc, s) => [...(await acc), ...(await page(s, now, deadline, doFetch))],
    Promise.resolve([]),
  );

  return dailyVolume(rows, now);
}
