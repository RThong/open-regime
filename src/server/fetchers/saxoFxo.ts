import { fetchWithTimeout, NonRetryableError, withRetry } from './http';

// 盛宝(Saxo)每天公布的场外外汇期权报价页「FX Options Analytics」:11 个货币对(含 XAU/XAG)的
// 平值隐含波动率 + 25Δ 风险逆转,期限 1w / 1m / 3m / 6m / 9m / 1y。静态 HTML、免 key、不用 Referer。
// 每天只发一份(页头「15 Dec 2026, 1230 GMT」),没有历史 → 快照型源,每天抓一次落库攒历史。
// 对过账(2026-12-15):USD/JPY 1m 6.82 / 6m 7.79 / RR 1m −1.45,与 Sentry(Investing.com 期权页)6.83 / 7.81 / −1.45、
// みんかぶ 6.83 / 7.76 / −1.43 一致 —— 都是银行间报价。
const URL = 'https://fxowebtools.saxobank.com/otc.html';

export const SAXO_TENORS = ['1w', '1m', '3m', '6m', '9m', '1y'] as const;
export type SaxoTenor = (typeof SAXO_TENORS)[number];

/** 一张表(平值 / 风险逆转)里某货币对各期限的值。 */
export type SaxoTable = Map<string, Record<SaxoTenor, number>>;

export type SaxoFxoReport = {
  /** 报价日(页头日期,GMT 12:30 快照) */
  date: string;
  atm: SaxoTable;
  rr25: SaxoTable;
};

const MONTHS: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

function parseDate(html: string): string {
  const m = html.match(/class="blogTitle">\s*(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}), \d{4} GMT/);
  if (!m || !MONTHS[m[2]]) throw new Error('盛宝期权页:页头日期解析不出(版式变了?)');

  return `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')}`;
}

/** 取某个标题(mainTitle)之后、下一个标题之前的那段 HTML。 */
function section(html: string, title: string): string {
  const start = html.search(new RegExp(`class="mainTitle">\\s*${title}\\s*<`));
  if (start < 0) throw new Error(`盛宝期权页:找不到「${title}」表(版式变了?)`);

  const rest = html.slice(start + 1);
  const next = rest.search(/class="mainTitle">/);

  return next < 0 ? rest : rest.slice(0, next);
}

function parseTable(html: string, title: string): SaxoTable {
  const body = section(html, title);

  // 表头期限必须正好是这 6 档、这个顺序,否则列会错位
  const tenors = [...body.matchAll(/<TH>([^<]+)<\/TH>/gi)].map((m) => m[1].trim().toLowerCase());
  if (tenors.join() !== SAXO_TENORS.join()) throw new Error(`盛宝期权页「${title}」表头期限变了:${tenors.join(',')}`);

  // 每行:货币对 → 即期 → 6 格「值 (日变动)」
  const rows = [...body.matchAll(/class="volPair">([A-Z]{6})<\/td>[\s\S]*?<\/tr>/g)];
  const table: SaxoTable = new Map(
    rows.map(([row, pair]) => {
      // 即期那格也是「数 (变动%)」的样子,先剔掉
      const quotes = row.replace(/<td class="spot">[\s\S]*?<\/td>/i, '');
      const cells = [...quotes.matchAll(/<TD[^>]*>\s*(-?\d+(?:\.\d+)?) \([^)]*\)\s*<\/TD>/gi)].map((c) => Number(c[1]));
      if (cells.length !== SAXO_TENORS.length)
        throw new Error(`盛宝期权页「${title}」${pair} 行有 ${cells.length} 格,应为 6`);

      return [pair, Object.fromEntries(SAXO_TENORS.map((t, i) => [t, cells[i]])) as Record<SaxoTenor, number>];
    }),
  );
  if (!table.has('USDJPY')) throw new Error(`盛宝期权页「${title}」没有 USDJPY 行(版式变了?)`);

  return table;
}

/** 解析报价页;版式不对一律抛,不悄悄丢格。 */
export function parseSaxoFxo(html: string): SaxoFxoReport {
  return {
    date: parseDate(html),
    atm: parseTable(html, 'ATM VOLATILITIES'),
    rr25: parseTable(html, '25-DELTA RISK REVERSAL'),
  };
}

/** 快照型源(不可回填)→ 用 withRetry 躲一次网络抖动;4xx 是源明确拒绝,不重试。 */
export function fetchSaxoFxo(): Promise<SaxoFxoReport> {
  return withRetry(async () => {
    const res = await fetchWithTimeout(URL, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (res.status >= 400 && res.status < 500) throw new NonRetryableError(`盛宝期权页 HTTP ${res.status}`);
    if (!res.ok) throw new Error(`盛宝期权页 HTTP ${res.status}`);

    const html = await res.text();
    // 版式不对是确定性的,再打一次结果不变
    try {
      return parseSaxoFxo(html);
    } catch (e) {
      throw new NonRetryableError((e as Error).message);
    }
  });
}
