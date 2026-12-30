// 标普 500 前瞻市盈率(未来 12 个月一致预期,底层 LSEG I/B/E/S):美联储《金融稳定报告》附表,1990-01 起月度。
// 报告一年两期、文件名写法每期不同(2026-november-… / november-2025-… / 2025-…)→ 从报告总页找最新一期的链接,别拼 URL。
// ⚠️ 源里日期一律写当月 1 日,脚注写明取的是**月末值**;唯一例外是最后一个月:取的是「数据截止日」(如 2026-10 那点是 10-28)。
//    照抄 1 日会让读数早出现一个月,所以这里改记到当月最后一个工作日 / 截止日。截止日只有报告 PDF 正文里有。
import { fetchWithTimeout } from './http';
import { pdfTexts } from './pdfText';

const ORIGIN = 'https://www.federalreserve.gov';
const INDEX = `${ORIGIN}/publications/financial-stability-report.htm`;
const UA = { 'User-Agent': 'Mozilla/5.0' };
const FIRST_MONTH = '1990-01';

type Point = { date: string; value: number };

/** 总页按时间倒序、一期一段:第一个带附表链接的段就是最新一期。PDF 只在同一段里找,免得配到上一期的 */
export function latestLinks(html: string): { tables: string; pdf: string } {
  const issue = html.split('</p>').find((p) => /financial-stability-report-accessibility-tables\.htm/i.test(p)) ?? '';
  const first = (re: RegExp) => re.exec(issue)?.[1];
  const tables = first(/href="([^"]*financial-stability-report-accessibility-tables\.htm)"/i);
  const pdf = first(/href="([^"]*financial-stability-report-\d{6,8}\.pdf)"/i);
  if (!tables || !pdf) throw new Error('金融稳定报告总页上找不到最新一期的附表 / PDF 链接');

  return { tables: new URL(tables, ORIGIN).href, pdf: new URL(pdf, ORIGIN).href };
}

/** 附表页 → 逐月 { month: 'YYYY-MM', value }。按表名找表(图号每期可能变),表头、月份连续、数值范围对不上就抛 */
export function parseForwardPe(html: string): { month: string; value: number }[] {
  const table = /<table[^>]*title="[^"]*S&amp;P 500 price-to-earnings ratio"[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1];
  if (!table) throw new Error('金融稳定报告附表:找不到「S&P 500 price-to-earnings ratio」');
  if (!/Forward Price-to-Earnings Ratio/i.test(table)) throw new Error('金融稳定报告附表:前瞻市盈率表头变了');

  const body = table.slice(table.indexOf('<tbody'));
  const rows = body
    .split(/<tr[\s>]/)
    .slice(1)
    .map((tr) => [...tr.matchAll(/<t[hd][^>]*>([^<]*)<\/t[hd]>/g)].map(([, s]) => s.trim()))
    .map(([date = '', value = '']) => ({ month: date.slice(0, 7), date, value: Number(value || Number.NaN) }));
  const bad = rows.find(
    (r, i) => r.date !== `${monthAfter(FIRST_MONTH, i)}-01` || !(r.value > 5 && r.value < 40), // 历史范围约 10~25
  );
  if (!rows.length || bad) throw new Error(`金融稳定报告附表:数据异常(${bad ? JSON.stringify(bad) : '0 行'})`);

  return rows.map(({ month, value }) => ({ month, value }));
}

function monthAfter(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** 当月最后一个工作日(不认假期:只差在月末撞上假日的那几个月,图上看不出、取利率时也只会往前找) */
export function lastWeekday(month: string): string {
  const d = new Date(`${monthAfter(month, 1)}-01T00:00:00Z`);
  const back = { 0: 2, 1: 3 }[d.getUTCDay()] ?? 1; // 次月 1 日是周日 / 周一 → 退到周五
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** 报告正文「… data as of October 28, 2026」→ 2026-10-28 */
export function parseCloseDate(texts: string[]): string {
  const re =
    /(?:information that was available|market conditions and data)\s+as\s+of\s+([A-Z][a-z]+)\s*(\d{1,2}),\s*(\d{4})/;
  const m = texts.map((t) => re.exec(t)).find(Boolean);
  const ms = m ? Date.parse(`${m[1]} ${m[2]}, ${m[3]} UTC`) : Number.NaN;
  if (Number.isNaN(ms)) throw new Error('金融稳定报告 PDF:找不到数据截止日');

  return new Date(ms).toISOString().slice(0, 10);
}

/** 月 → 实际日期:最后一个月若就是截止日所在月,记截止日;其余记月末。截止日不在最后一月或次月 = 附表与 PDF 不是同一期 */
export function datePoints(rows: { month: string; value: number }[], closeDate: string): Point[] {
  const last = rows.at(-1)?.month ?? '';
  if (![last, monthAfter(last, 1)].includes(closeDate.slice(0, 7))) {
    throw new Error(`金融稳定报告:附表末月 ${last} 与数据截止日 ${closeDate} 对不上`);
  }

  return rows.map(({ month, value }, i) => ({
    date: i === rows.length - 1 && closeDate.startsWith(month) ? closeDate : lastWeekday(month),
    value,
  }));
}

async function get(url: string): Promise<Response> {
  const res = await fetchWithTimeout(url, { headers: UA }, 30_000);
  if (!res.ok) throw new Error(`金融稳定报告 ${url}: ${res.status}`);
  return res;
}

export async function fetchFedForwardPe(): Promise<Point[]> {
  const { tables, pdf } = latestLinks(await (await get(INDEX)).text());
  const [html, report] = await Promise.all([get(tables).then((r) => r.text()), get(pdf).then((r) => r.arrayBuffer())]);

  return datePoints(parseForwardPe(html), parseCloseDate(pdfTexts(report)));
}
