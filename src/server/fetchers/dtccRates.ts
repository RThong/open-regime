import { unzipSync, strFromU8 } from 'fflate';
import { fetchWithTimeout } from './http';
import { splitCsvLine } from './dtccCds';

// DTCC 按 CFTC 规则公开披露的利率掉期成交(全币种、全品种一份文件),按品种筛即期起息成交。免 key,每天一个 zip
// (压缩约 0.5~1.4MB)。历史:滚动约 2.0 年,过期回 403。用它的:通胀掉期(dtccZcis)、日元 OIS 历史(dtccJpyOis)。
function fileUrl(d: string) {
  return `https://kgc0418-tdw-data-0.s3.amazonaws.com/cftc/eod/CFTC_CUMULATIVE_RATES_${d.replaceAll('-', '_')}.zip`;
}

export type RateSwapSpec<T extends string> = {
  /** 「UPI FISN」列的值 */
  fisn: string;
  /** 「UPI Underlier Name」列是不是要的标的 */
  isUnderlier: (name: string) => boolean;
  /** 期限 → 年数 */
  tenors: Readonly<Record<T, number>>;
  /** 即期起息 = 起息日在成交日之后 0~N 天 */
  maxSpotLagDays: number;
  /** 剔掉带前端费(UFRO)的单:旧仓位转让 / 换票息,固定利率不是市价,差额用前端费补 */
  skipUpfront?: true;
};
/** rate = 固定利率(%)。 */
export type RateSwapTrade<T extends string> = { id: string; tenor: T; date: string; rate: number };
export type RateSwapDay<T extends string> = { trades: RateSwapTrade<T>[]; cancelled: string[] };

const DAY_MS = 86_400_000;
// 期限 = 到期日离起息日整 N 年 ±5 天
const TENOR_SLACK_DAYS = 5;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
}

function addYears(iso: string, n: number): string {
  return `${Number(iso.slice(0, 4)) + n}${iso.slice(4)}`;
}

/**
 * 一天的披露文件 → 指定品种各期限即期起息的真实新成交 + 这份文件里所有撤销行指向的原 ID。
 * ⚠️ 成交里混着几个月前起息的「老化」合约,必须按起息日筛,**下限也要卡**(起息日早于成交日的就是老合约)。
 */
export function parseRateSwaps<T extends string>(csv: string, spec: RateSwapSpec<T>): RateSwapDay<T> {
  const [header, ...lines] = csv.split('\n').map((l) => l.replace(/\r$/, ''));
  const cols = splitCsvLine(header);
  const col = (name: string) => {
    const i = cols.indexOf(name);
    if (i < 0) throw new Error(`DTCC CFTC 利率 CSV 缺列「${name}」(表头可能改版)`);
    return i;
  };
  const c = {
    dissId: col('Dissemination Identifier'),
    origId: col('Original Dissemination Identifier'),
    action: col('Action type'),
    event: col('Event type'),
    exec: col('Execution Timestamp'),
    effective: col('Effective Date'),
    expiry: col('Expiration Date'),
    fixed1: col('Fixed rate-Leg 1'),
    fixed2: col('Fixed rate-Leg 2'),
    fisn: col('UPI FISN'),
    underlier: col('UPI Underlier Name'),
    payType: spec.skipUpfront ? col('Other payment type') : -1,
  };

  // 文件约 2.3 万行,先按子串粗筛再拆列(撤销行不限产品,要留着)
  const rows = lines.filter((l) => l.includes(spec.fisn) || l.includes('EROR')).map(splitCsvLine);
  const cancelled = rows.filter((f) => f[c.action] === 'EROR').map((f) => f[c.origId]);

  const trades = rows.flatMap((f) => {
    if (f[c.action] !== 'NEWT' || f[c.event] !== 'TRAD' || f[c.fisn] !== spec.fisn) return [];
    if (!spec.isUnderlier(f[c.underlier])) return [];
    if (spec.skipUpfront && f[c.payType].includes('UFRO')) return [];

    const date = f[c.exec].slice(0, 10);
    const eff = f[c.effective];
    const lag = daysBetween(date, eff);
    if (!(lag >= 0 && lag <= spec.maxSpotLagDays)) return [];

    const tenor = (Object.keys(spec.tenors) as T[]).find(
      (t) => Math.abs(daysBetween(addYears(eff, spec.tenors[t]), f[c.expiry])) <= TENOR_SLACK_DAYS,
    );
    // 固定利率可能填在哪条腿上(实测约 3% 的行在 Leg 2),小数
    const rate = Number(f[c.fixed1] || f[c.fixed2]) * 100;
    return tenor && Number.isFinite(rate) && f[c.fixed1] + f[c.fixed2] !== ''
      ? [{ id: f[c.dissId], tenor, date, rate }]
      : [];
  });

  return { trades, cancelled };
}

// 同单名 / CDX:文件里混着补报的旧单,只收披露前 7 天内成交的
const MAX_REPORT_LAG_DAYS = 7;

/** 某天的披露文件;源已不保留那天(403/404)回 null,其它失败抛错。 */
export async function fetchRateSwapDay<T extends string>(
  date: string,
  spec: RateSwapSpec<T>,
  doFetch = fetchWithTimeout,
): Promise<RateSwapDay<T> | null> {
  const res = await doFetch(fileUrl(date), undefined, 60_000);
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`DTCC CFTC 利率 ${date} 下载失败:${res.status}`);

  const files = Object.values(unzipSync(new Uint8Array(await res.arrayBuffer())));
  if (files.length !== 1) throw new Error(`DTCC CFTC 利率 ${date}:zip 里应只有一个 CSV,实际 ${files.length} 个`);

  const earliest = new Date(Date.parse(date) - MAX_REPORT_LAG_DAYS * DAY_MS).toISOString().slice(0, 10);
  const day = parseRateSwaps(strFromU8(files[0]), spec);

  return { ...day, trades: day.trades.filter((t) => t.date >= earliest) };
}
