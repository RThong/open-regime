// Damodaran 月度隐含股权风险溢价(ERP):NYU Stern 官网 xlsx,免 key,每月初更新一行(当月 1 日的读数)。
// 取「Historical ERP」表的 I 列「ERP (T12 m with sustainable payout)」—— 他自己首推的那一列;该列 2016 年起才有值
// (文件 2008-09 起,更早几年只有别的口径)。
// ⚠️ 文件是 **1904 日期系统**(Mac 老文件,workbookPr date1904="1"):日期序号按 1900 系统读会早 4 年。
// ⚠️ 表头逐格核对(A1 日期、I1 口径名),改版就抛,不静默换列。
import { openXlsx } from './xlsx';
import { fetchWithTimeout } from './http';

const URL = 'https://pages.stern.nyu.edu/~adamodar/pc/implprem/ERPbymonth.xlsx';
const SHEET = 'Historical ERP';
const HEADERS = { A: 'Start of month', I: 'ERP (T12 m with sustainable payout)' } as const;

type Point = { date: string; value: number };

// Excel 1900 系统的 0 = 1899-12-30(含 1900-02-29 那个历史 bug 的抵消);1904 系统再加 1462 天
function serialToIso(serial: number, date1904: boolean): string {
  const ms = Date.UTC(1899, 11, 30) + (serial + (date1904 ? 1462 : 0)) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** 一行里各列的原始值:共享字符串返回下标前缀 s:,数值原样 */
function cells(rowXml: string): Record<string, string> {
  return Object.fromEntries(
    [...rowXml.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)].flatMap(([, col, attrs, inner]) => {
      const v = /<v>([^<]*)<\/v>/.exec(inner ?? '')?.[1];
      return v === undefined ? [] : [[col, /\bt="s"/.test(attrs) ? `s:${v}` : v]];
    }),
  );
}

export function parseErpXlsx(buf: ArrayBuffer): Point[] {
  const book = openXlsx(buf);
  const sheet = book.sheet(SHEET);
  if (!sheet) throw new Error(`Damodaran ERP:找不到工作表「${SHEET}」`);

  const strings = book.sharedStrings().map((s) => s.replace(/&amp;/g, '&'));
  const rows = [...sheet.matchAll(/<row [^>]*\br="(\d+)"[^>]*>(.*?)<\/row>/gs)].map(([, r, body]) => ({
    r,
    c: cells(body),
  }));
  const header = rows.find((x) => x.r === '1')?.c ?? {};
  const text = (v: string | undefined) => (v?.startsWith('s:') ? strings[Number(v.slice(2))] : v);
  const bad = Object.entries(HEADERS).filter(([col, name]) => text(header[col]) !== name);
  if (bad.length) throw new Error(`Damodaran ERP:表头变了(${bad.map(([c]) => `${c}1=${text(header[c])}`).join(', ')})`);

  const points = rows
    .filter((x) => x.r !== '1' && x.c.A && x.c.I && !x.c.I.startsWith('s:'))
    .map((x) => ({ date: serialToIso(Number(x.c.A), book.date1904), value: Number(x.c.I) * 100 }));

  // 每点必须是月初、严格升序、数值合理(1%~15%)
  const wrong = points.find(
    (p, i) => !p.date.endsWith('-01') || (i > 0 && p.date <= points[i - 1].date) || !(p.value > 1 && p.value < 15),
  );
  if (!points.length || wrong) throw new Error(`Damodaran ERP:数据异常(${wrong ? JSON.stringify(wrong) : '0 行'})`);

  return points;
}

export async function fetchDamodaranErp(): Promise<Point[]> {
  const res = await fetchWithTimeout(URL, {}, 30_000);
  if (!res.ok) throw new Error(`Damodaran ERP 下载失败:${res.status}`);

  return parseErpXlsx(await res.arrayBuffer());
}
