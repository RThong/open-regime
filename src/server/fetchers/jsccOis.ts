import { strFromU8, unzlibSync } from 'fflate';
import { fetchWithTimeout, NonRetryableError, withRetry } from './http';

// 日本证券清算机构(JSCC)每天公布的日元 OIS(隔夜指数掉期,浮动端 TONA)结算利率,1D~40Y 共 35 档,15:02 市价的均值。
// 免 key。统计页上只挂当天那一份 PDF(约 20:12 JST 换新,旧的随即 404)→ 快照型源,每天抓一次落库攒历史。
// ⚠️ 文件条款:严禁对外再分发 → 数据只进私有库,不能放进公开仓库(测试夹具用编造的数)。
// ⚠️ 同页的 irs_toukei_nitiji_*.xlsx 是清算金额统计,没有利率,别取错。
const PAGE_URL = 'https://www.jpx.co.jp/jscc/toukei_irs.html';

export const JSCC_OIS_TENORS = [
  ...['1D', '1W', '2W', '3W'],
  ...['1M', '2M', '3M', '4M', '5M', '6M', '7M', '8M', '9M', '10M', '11M'],
  ...['1Y', '15M', '18M', '2Y', '3Y', '4Y', '5Y', '6Y', '7Y', '8Y', '9Y', '10Y', '11Y', '12Y'],
  ...['15Y', '20Y', '25Y', '30Y', '35Y', '40Y'],
];

export type JsccOisReport = {
  /** 公布日 */
  date: string;
  /** 期限 → 利率(%) */
  rates: Record<string, number>;
};

type TextItem = { x: number; y: number; text: string };

// 同一行的格子 y 完全相同(Excel 导出),留一点浮点余量;OIS 数值列的 x 与表头差约 2 个点,相邻一格(期限 / 单位)隔 12 以上
const SAME_ROW = 0.5;
const SAME_COLUMN = 10;

/** 年月日 → YYYY-MM-DD;不存在的日期(2 月 31 日会被顺延)抛。 */
function isoDate(y: string, m: string, d: string): string {
  const date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) throw new Error(`JSCC:日期不对 ${date}`);

  return date;
}

/** 统计页 → 当天 PDF 的地址与文件名里的日期。 */
export function parseJsccPage(html: string): { url: string; date: string } {
  const m = html.match(/href="([^"]*\/SettlementRates_(\d{4})(\d{2})(\d{2})\.pdf)"/);
  if (!m) throw new Error('JSCC 统计页:找不到 SettlementRates PDF 链接(版式变了?)');

  return { url: new URL(m[1], PAGE_URL).href, date: isoDate(m[2], m[3], m[4]) };
}

function inflate(bytes: Uint8Array): string {
  try {
    return strFromU8(unzlibSync(bytes), true);
  } catch {
    // 图片等别的编码的流
    return '';
  }
}

/** 页面内容流里的文字块(位置 + 文字)。只认普通编码的字串(期限、数字、% 都是);日文字体的十六进制字串取不出、当空。 */
function textItems(pdf: Uint8Array): TextItem[] {
  const raw = strFromU8(pdf, true);

  return [...raw.matchAll(/stream\r?\n/g)]
    .filter((m) => raw.slice(m.index - 3, m.index) !== 'end')
    .map((m) => {
      const start = m.index + m[0].length;
      return inflate(pdf.slice(start, raw.indexOf('endstream', start)));
    })
    .flatMap((content) => [...content.matchAll(/\bBT\s([\s\S]*?)\bET\b/g)])
    .flatMap(([, block]) => {
      const pos = block.match(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/);
      const text = [...block.matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map((s) => s[1].replace(/\\(.)/g, '$1')).join('');
      return pos && text.trim() ? [{ x: Number(pos[1]), y: Number(pos[2]), text: text.trim() }] : [];
    });
}

/** 恰好一个才返回,否则抛(版式变了)。 */
function only(items: TextItem[], what: string): TextItem {
  if (items.length !== 1) throw new Error(`JSCC PDF:${what}应恰好一个,实际 ${items.length} 个(版式变了?)`);
  return items[0];
}

/**
 * PDF → 公布日 + 各期限 OIS 利率(%)。表里并排好几栏(OIS / 各种 TIBOR,后者有的是 bp 价差):
 * 数值只取「JPY OIS」表头正下方那一列、且左邻是期限、右邻是「%」的格 —— 换栏序、共用期限列都不会串到 TIBOR。
 * 缺档 / 重复一律抛;多出来的新期限不算错(快照漏一天补不回,别因为加了一档就整天丢)。
 */
export function parseJsccOisPdf(pdf: Uint8Array): JsccOisReport {
  const items = textItems(pdf);
  const header = only(
    items.filter((i) => i.text === 'JPY OIS'),
    '「JPY OIS」表头',
  );
  const [y, m, d] = only(
    items.filter((i) => /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(i.text)),
    '日期',
  ).text.split('/');

  const rows = items
    .filter((i) => i.y < header.y && Math.abs(i.x - header.x) < SAME_COLUMN && /^-?\d+\.\d+$/.test(i.text))
    .flatMap((value) => {
      const row = items.filter((i) => Math.abs(i.y - value.y) < SAME_ROW).sort((a, b) => a.x - b.x);
      const at = row.indexOf(value);
      return row[at + 1]?.text === '%' && at > 0 ? [{ tenor: row[at - 1].text, rate: Number(value.text) }] : [];
    });

  const entries = JSCC_OIS_TENORS.map((tenor) => {
    const hits = rows.filter((r) => r.tenor === tenor);
    if (hits.length !== 1) throw new Error(`JSCC PDF:OIS 栏 ${tenor} 应恰好一行「数 + %」,实际 ${hits.length} 行`);
    return [tenor, hits[0].rate] as const;
  });

  return { date: isoDate(y, m, d), rates: Object.fromEntries(entries) };
}

async function get(url: string): Promise<Response> {
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`JSCC HTTP ${res.status} ${url}`);
  return res;
}

/** 版式不对是确定性的,再打一次结果不变。 */
function parseOnce<T>(parse: () => T): T {
  try {
    return parse();
  } catch (e) {
    throw new NonRetryableError((e as Error).message);
  }
}

/** 快照型源 → withRetry。HTTP 4xx 也重试:正赶上换文件时旧链接会 404,重读统计页就拿到新链接。 */
export function fetchJsccOis(): Promise<JsccOisReport> {
  return withRetry(async () => {
    const html = await (await get(PAGE_URL)).text();
    const { url, date } = parseOnce(() => parseJsccPage(html));
    const pdf = new Uint8Array(await (await get(url)).arrayBuffer());

    const report = parseOnce(() => parseJsccOisPdf(pdf));
    if (report.date !== date) throw new NonRetryableError(`JSCC:PDF 内日期 ${report.date} 与文件名 ${date} 对不上`);

    return report;
  });
}
