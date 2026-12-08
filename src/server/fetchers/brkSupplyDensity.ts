/**
 * BTC 链上序列(BRK 现成值):供应密度 + 估值两条 MVRV / AVIV + 已实现亏损(7 日合计 ÷ 持仓成本)。
 *
 * BTC 已实现供应密度(Realized Supply Density,Glassnode 同名指标的免费复刻)的原始日值:
 * 成本价落在当日收盘价 ±5% 内的 BTC ÷ 总供应量,百分点。Murphy(@Murphychen888)的「供应集中度」= 这条的 7 日均线。
 *
 * 源:BRK(Bitcoin Research Kit,开源 MIT,github.com/bitcoinresearchkit/mono)自建全节点算好的现成序列
 * `supply_density`,公开 API `bitview.space/api/series/{id}/day1`,免 key。一次请求即全段历史。
 * 口径(实读源码确认):`crates/bitview_urpd/src/density_band.rs` 的 [0.95, 1.05] × 收盘价,
 * URPD 价格档 4 位有效数字(`COST_BASIS_PRICE_DIGITS`),比我们以前自算用的 log2000 粗档更准。
 *
 * ⚠️ 2026-10-30 v0.13.0 删了 `/api/urpd/{cohort}/dates`、URPD 改列式 —— 以前自算 URPD 那版当天就断了。
 *    改读现成序列,对源的依赖只剩「序列名 + 一个数组」。BRK 还在 1.0 前,小版本约 1~2 个月一次破坏性改动,
 *    每版的 API 变动 / 序列改名列在 bitview.space/changes/。
 * ⚠️ `day1` 的数组下标是**日历日**(下标 0 = 2009-01-01,逐日连续),日期别自己推:同一 index 的 `date` 序列给出。
 *    2010-08-16 前没有交易所价格,值是 null。
 * ⚠️ 当天(UTC)那个点是盘中值,收盘前会变 → job 每轮全量覆盖写,次日自然变成收盘值。
 * ⚠️ 个人维护的免费服务、无 SLA。挂了可自建(要比特币全节点,区块文件 ~700GB + BRK ~290GB)。
 */
import { fetchWithTimeout, NonRetryableError } from './http';

const BASE = 'https://bitview.space/api/series';

type SeriesData = { index: string; type: string; start: number; data: unknown[] };

export type DensityPoint = { date: string; value: number };

const DAY_MS = 86400_000;

function isDay1(s: unknown): s is SeriesData {
  const o = s as Partial<SeriesData> | null;
  return o?.index === 'day1' && o.start === 0 && Array.isArray(o.data);
}

// `Date.parse('2026-02-30')` 会滚到 3 月,只靠正则挡不住,要回转一遍比对
function isRealDay(d: unknown): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(d);

  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
}

// 下标即日历日:日期必须真实存在且逐日连续,否则按下标对齐会错位
function isContiguousDays(data: unknown[]) {
  return data.every(
    (d, i) => isRealDay(d) && (i === 0 || Date.parse(d) - Date.parse(data[i - 1] as string) === DAY_MS),
  );
}

async function fetchDay1(id: string): Promise<unknown> {
  const res = await fetchWithTimeout(`${BASE}/${id}/day1`, undefined, 60_000);
  // 序列被改名 / 删掉回 404,下次重试结果不变
  if (res.status === 404) throw new NonRetryableError(`BRK 序列 ${id} → 404(可能被改名,查 bitview.space/changes/)`);
  if (!res.ok) throw new Error(`BRK 序列 ${id} → HTTP ${res.status}`);

  return res.json().catch(() => {
    throw new NonRetryableError(`BRK 序列 ${id} 响应不是 JSON`);
  });
}

/** 一条 BRK 序列的口径:序列名、源标的单位(`type`)、合法值区间。单位一变 type 跟着变,光靠区间挡不住。 */
type Day1Spec = { id: string; type: string; min: number; max: number };

/** 只取、只校验这天之后的点(与 live/market 的 BTC_START 一致)。 */
const CHECK_FROM = '2012-01-01';

const DENSITY: Day1Spec = { id: 'supply_density', type: 'Percent', min: 0, max: 100 };
// MVRV = 现价 ÷ 全市场持仓成本(realized price);AVIV = 现价 ÷ True Market Mean(活跃投资者成本,Cointime 口径)。
// 历史区间约 0.4~6,给宽一点只挡「单位换成百分数」这类口径漂移
const MVRV: Day1Spec = { id: 'mvrv', type: 'Multiple', min: 0, max: 20 };
const AVIV: Day1Spec = { id: 'aviv', type: 'Multiple', min: 0, max: 20 };

/**
 * 纯函数:把一条 day1 序列与 date 序列按下标对齐成点列,跳过 null。格式漂移直接抛,别静默写进假数。
 * 值序列允许比 date 短(跨日那一刻 date 先长一格),反过来没日期可对 → 抛。
 */
function zipDay1(series: unknown, dates: unknown, spec: Day1Spec): DensityPoint[] {
  const shapeOk =
    isDay1(series) && isDay1(dates) && series.data.length <= dates.data.length && isContiguousDays(dates.data);
  if (!shapeOk) throw new NonRetryableError(`BRK ${spec.id} / date 序列格式异常`);
  if (series.type !== spec.type) throw new NonRetryableError(`BRK ${spec.id} 单位变了:${series.type}`);

  // 2012 年前的点不要(live/market 也从 BTC_START = 2012 起截):BRK 2026-11 重算后,MVRV 在 2010-08 刚开始有持仓成本的
  // 那 20 天是 78 → 17 的合法大值,越界检查管到那里会让整条抛错(11-20 起面板一直沿用上次就是这个)
  const points = series.data.flatMap((value, i) =>
    value == null || (dates.data[i] as string) < CHECK_FROM ? [] : [{ date: dates.data[i] as string, value }],
  );
  const bad = points.find((p) => !(typeof p.value === 'number' && p.value >= spec.min && p.value <= spec.max));
  if (bad) throw new NonRetryableError(`BRK ${spec.id} ${bad.date} 越界或非数字:${bad.value}`);

  return points as DensityPoint[];
}

export function zipDensity(density: unknown, dates: unknown): DensityPoint[] {
  return zipDay1(density, dates, DENSITY);
}

/** 全段原始日值(升序)。 */
export async function fetchSupplyDensitySeries(): Promise<DensityPoint[]> {
  const [density, dates] = await Promise.all([fetchDay1('supply_density'), fetchDay1('date')]);

  return zipDensity(density, dates);
}

export type BtcValuation = { mvrv: DensityPoint[]; aviv: DensityPoint[] };

/**
 * 值序列尾部必须跟上 date 序列(跨日那一刻允许短一格):短得更多 / 末尾是 null = 截短或停更。
 * 供应密度那条只挂「停更」告警,估值这两条没有单独的告警,截短直接当失败。
 */
function checkTail(points: DensityPoint[], dates: unknown, spec: Day1Spec): DensityPoint[] {
  const all = (dates as SeriesData).data as string[];
  const last = points.at(-1)?.date;
  if (!last || last < all[all.length - 2])
    throw new Error(`BRK ${spec.id} 尾部截短:最新 ${last},date 到 ${all.at(-1)}`);

  return points;
}

// 已实现亏损 7 日合计 / 全市场持仓成本(realized cap),都是美元;上限只挡单位漂移
const REALIZED_LOSS_1W: Day1Spec = { id: 'realized_loss_sum_1w', type: 'Dollars', min: 0, max: 1e15 };
const REALIZED_CAP: Day1Spec = { id: 'realized_cap', type: 'Dollars', min: 0, max: 1e15 };

/**
 * 纯函数:7 日已实现亏损 ÷ 同日持仓成本 × 100(%)。按日期对齐,持仓成本 ≤ 0 的日子跳过。
 * 除以持仓成本是为了跨年可比(币价涨十倍,同样的恐慌抛售亏损金额也大十倍)。
 */
export function relRealizedLoss(loss: DensityPoint[], cap: DensityPoint[]): DensityPoint[] {
  const capBy = new Map(cap.map((p) => [p.date, p.value]));

  return loss.flatMap((p) => {
    const c = capBy.get(p.date);
    return c && c > 0 ? [{ date: p.date, value: (p.value / c) * 100 }] : [];
  });
}

/** 已实现亏损(7 日合计)÷ 持仓成本,%,全段日值(升序),一次三个请求。当天 UTC 那点只累计到抓取时刻。 */
export async function fetchBtcRealizedLoss(): Promise<DensityPoint[]> {
  const [loss, cap, dates] = await Promise.all([
    fetchDay1(REALIZED_LOSS_1W.id),
    fetchDay1(REALIZED_CAP.id),
    fetchDay1('date'),
  ]);

  return relRealizedLoss(
    checkTail(zipDay1(loss, dates, REALIZED_LOSS_1W), dates, REALIZED_LOSS_1W),
    checkTail(zipDay1(cap, dates, REALIZED_CAP), dates, REALIZED_CAP),
  );
}

// 短期持有者(持币 < 155 天)当天卖出的币:卖价 ÷ 买价(按币值加权)。> 1 = 整体赚着卖,< 1 = 亏着卖;2012 起实测 0.81~1.10
const STH_SOPR: Day1Spec = { id: 'sth_sopr_24h', type: 'Multiple', min: 0, max: 10 };

/** 短期持有者 SOPR 全段日值(升序),一次两个请求。当天 UTC 那点只累计到抓取时刻。 */
export async function fetchBtcSthSopr(): Promise<DensityPoint[]> {
  const [sopr, dates] = await Promise.all([fetchDay1(STH_SOPR.id), fetchDay1('date')]);

  return checkTail(zipDay1(sopr, dates, STH_SOPR), dates, STH_SOPR);
}

/** MVRV / AVIV 全段日值(升序),一次三个请求。 */
export async function fetchBtcValuation(): Promise<BtcValuation> {
  const [mvrv, aviv, dates] = await Promise.all([fetchDay1(MVRV.id), fetchDay1(AVIV.id), fetchDay1('date')]);

  return {
    mvrv: checkTail(zipDay1(mvrv, dates, MVRV), dates, MVRV),
    aviv: checkTail(zipDay1(aviv, dates, AVIV), dates, AVIV),
  };
}
