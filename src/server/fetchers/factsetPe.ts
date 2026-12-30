// FactSet Earnings Insight 周报(PDF)正文里的标普 500 前瞻 12 个月市盈率,接在美联储附表最后一点之后。
// 每周五发(碰上休市提前到周四 / 周三,如 2024-07-03),感恩节 / 圣诞 / 部分夏季周不发 → 404 当作那周没有。旧期的 PDF 一直在,漏了能补。
// ⚠️ 计价日是**发布前一个交易日的收盘**(2026-12-18 那期写「较 9-30 跌 5.9%」= 12-17 收盘的 −5.95%),点记在前一天
//    (前一天若休市,由调用方按标普的交易日再往前挪,见 analytics/forwardErp 的 snapToTradingDays)。
// ⚠️ 站点有频率限制:短时间几百次请求会回 429、至少持续几分钟 → 逐期串行、已取过的不重取。
// ⚠️ 正文只给一位小数,换成盈利收益率约有 ±0.02 个百分点的舍入误差。
import { fetchWithTimeout } from './http';
import { pdfTexts } from './pdfText';

const BASE =
  'https://advantage.factset.com/hubfs/Website/Resources%20Section/Research%20Desk/Earnings%20Insight/EarningsInsight_';
const DAY_MS = 86_400_000;
const GAP_MS = 500;

type Point = { date: string; value: number };

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 计价日在 since 之后、发布日不晚于 today 的各周五 */
export function fridaysAfter(since: string, today: string): string[] {
  const start = Date.parse(since) + 2 * DAY_MS; // 周五发、记周四:周四 > since ⇒ 周五 ≥ since + 2
  const first = start + ((5 - new Date(start).getUTCDay() + 7) % 7) * DAY_MS;
  const n = Math.floor((Date.parse(today) - first) / (7 * DAY_MS)) + 1;
  return Array.from({ length: Math.max(0, n) }, (_, i) => iso(first + i * 7 * DAY_MS));
}

/** 正文 → 市盈率。同一个数在正文里至少出现一次、各处必须一致;发布日也要对上,防止拿到别期 */
export function parseEdition(texts: string[], published: string): number {
  const all = texts.join('\n');
  const label = new Date(published).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  if (!all.includes(label)) throw new Error(`FactSet ${published}:正文里没有发布日 ${label}`);

  const found = [...all.matchAll(/forward\s+12-month\s+P\/E\s+ratio(?:\s+for\s+the\s+S&P\s+500)?\s+is\s+(\d+\.\d+)/gi)];
  const values = [...new Set(found.map((m) => Number(m[1])))];
  if (values.length !== 1 || !(values[0] > 5 && values[0] < 40)) {
    throw new Error(`FactSet ${published}:前瞻市盈率认不出(${values.join(' / ') || '没找到'})`);
  }

  return values[0];
}

/** 一期:没有(404)→ null;其它非 200(含 429)一律抛,不能当成「那周没发」 */
async function fetchEdition(published: string): Promise<number | null> {
  const [y, m, d] = published.split('-');
  const res = await fetchWithTimeout(
    `${BASE}${m}${d}${y.slice(2)}.pdf`,
    { headers: { 'User-Agent': 'Mozilla/5.0' } },
    30_000,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`FactSet ${published}: ${res.status}`);

  return parseEdition(pdfTexts(await res.arrayBuffer()), published);
}

function daysBefore(date: string, n: number): string {
  return iso(Date.parse(date) - n * DAY_MS);
}

/** 依次问这几天,第一个有的就是那周的;都 404 → 那周没发 */
async function firstEdition(
  [published, ...rest]: string[],
  edition: typeof fetchEdition,
): Promise<{ published: string; value: number } | null> {
  if (!published) return null;
  const value = await edition(published);
  return value === null ? firstEdition(rest, edition) : { published, value };
}

// 取到一期记一期:中途被限流时,下次从断的地方接着取,不从头再来
const done = new Map<string, number>();

/**
 * since(不含)之后的全部周点,升序。known = 上次已取到的,不重取。
 * ponytail: 只补 known 最后一点之后的周;订正版(文件名带 A,如 121826A)不看 —— 实测那期市盈率没变,真改了再加。
 */
export async function fetchFactsetPe(
  since: string,
  known: Point[] = [],
  now = new Date(),
  edition = fetchEdition,
): Promise<Point[]> {
  known.forEach((p) => {
    done.set(p.date, p.value);
  });
  // 已取到的最后一期所在那周不用再问(周三 / 周四发的,当周周五不会再有一期)
  const latest = [...done.keys()].toSorted().at(-1) ?? '';
  const weeks = fridaysAfter(since, iso(now.getTime())).filter((friday) => daysBefore(friday, 5) > latest);

  await weeks.reduce(async (prev, friday) => {
    await prev;
    const hit = await firstEdition([friday, daysBefore(friday, 1), daysBefore(friday, 2)], edition);
    if (hit) done.set(daysBefore(hit.published, 1), hit.value);
    if (edition === fetchEdition) await Bun.sleep(GAP_MS);
  }, Promise.resolve());

  return [...done]
    .filter(([date]) => date > since)
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
