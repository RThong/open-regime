import { expect, test } from 'bun:test';
import { zlibSync } from 'fflate';
import { forwardErp, snapToTradingDays, splicePe } from '../analytics/forwardErp';
import { TIPS_10Y_1999_2002 } from '../analytics/tipsEarly';
import { fetchFactsetPe, fridaysAfter, parseEdition } from './factsetPe';
import { datePoints, lastWeekday, latestLinks, parseCloseDate, parseForwardPe } from './fedForwardPe';
import { pdfTexts } from './pdfText';

function latin1(b: Uint8Array) {
  return Array.from(b, (c) => String.fromCharCode(c)).join('');
}
function table(rows: [string, string][], head = 'Forward Price-to-Earnings Ratio') {
  return `<table class="pubtables" title="Figure 1.4. S&amp;P 500 price-to-earnings ratio"><thead><tr><th>Date</th><th>${head}</th></tr></thead><tbody>
  ${rows.map(([d, v]) => `<tr>\n<th class="stub">${d}</th>\n<td class="data">${v}</td></tr>`).join('\n')}</tbody></table>`;
}

test('PDF:解压内容流、拼 TJ 片段、还原转义;解不开的流跳过', () => {
  const content = latin1(zlibSync(new TextEncoder().encode('BT [(The for)-3(ward \\(12\\))] TJ ET')));
  const pdf = `%PDF-1.7\nstream\r\nnot deflate\r\nendstream\nstream\r\n${content}\r\nendstream`;
  expect(pdfTexts(Uint8Array.from(pdf, (c) => c.charCodeAt(0)).buffer)).toEqual(['The forward (12)']);
  expect(() => pdfTexts(new TextEncoder().encode('<html>').buffer as ArrayBuffer)).toThrow('不是 PDF');
});

test('总页:取第一条(最新一期)附表与 PDF', () => {
  const html = `<p>总述 <a href="/publications/files/financial-stability-report-20250101.pdf">PDF</a></p>
    <p><a href="/publications/files/financial-stability-report-20261113.pdf">PDF</a>
    <a href="/publications/2026-november-financial-stability-report-accessibility-tables.htm">x</a></p>
    <p><a href="/publications/files/financial-stability-report-20260508.pdf">PDF</a>
    <a href="/publications/2026-may-financial-stability-report-accessibility-tables.htm">x</a></p>`;
  expect(latestLinks(html)).toEqual({
    tables:
      'https://www.federalreserve.gov/publications/2026-november-financial-stability-report-accessibility-tables.htm',
    pdf: 'https://www.federalreserve.gov/publications/files/financial-stability-report-20261113.pdf',
  });
  // 新一期那段里认不出 PDF:宁可抛,不拿下一段(上一期)的凑
  expect(() => latestLinks(html.replace('report-20261113.pdf', 'report-nov.pdf'))).toThrow('找不到');
  expect(() => latestLinks('<a href="/x.htm">')).toThrow('找不到');
});

test('附表:逐月取值;缺月 / 换表头 / 空格子都抛', () => {
  const ok: [string, string][] = [
    ['1990-01-01', '11.35'],
    ['1990-02-01', '11.32'],
  ];
  expect(parseForwardPe(table(ok))).toEqual([
    { month: '1990-01', value: 11.35 },
    { month: '1990-02', value: 11.32 },
  ]);
  expect(() => parseForwardPe(table([ok[0], ['1990-03-01', '11.3']]))).toThrow('数据异常');
  expect(() => parseForwardPe(table([ok[0], ['1990-02-01', '']]))).toThrow('数据异常');
  expect(() => parseForwardPe(table(ok, 'Trailing Ratio'))).toThrow('表头');
});

test('日期:月末落在工作日;最后一月用数据截止日,截止日在次月时仍是月末', () => {
  expect(['2026-10', '2026-02', '2026-05'].map(lastWeekday)).toEqual(['2026-10-30', '2026-02-27', '2026-05-29']);
  const rows = [
    { month: '2026-09', value: 1 },
    { month: '2026-10', value: 2 },
  ];
  expect(datePoints(rows, '2026-10-28').map((p) => p.date)).toEqual(['2026-09-30', '2026-10-28']);
  expect(datePoints(rows, '2026-11-03').map((p) => p.date)).toEqual(['2026-09-30', '2026-10-30']);
  expect(() => datePoints(rows, '2026-04-22')).toThrow('对不上');
  expect(parseCloseDate(['x', 'reflects market conditions and data as of October28, 2026.'])).toBe('2026-10-28');
  expect(() => parseCloseDate(['as of October 28, 2026'])).toThrow('截止日');
});

test('FactSet 正文:各处一致才收,别期 / 不一致 / 没有都抛', () => {
  const page = 'December 18, 2026 The forward 12-month P/E ratio for the S&P 500 is 16.9. This';
  expect(parseEdition([page, 'The forward 12-month P/E ratio is 16.9, which'], '2026-12-18')).toBe(16.9);
  expect(() => parseEdition([page], '2026-12-11')).toThrow('发布日');
  expect(() => parseEdition([page, 'forward 12-month P/E ratio is 17.0'], '2026-12-18')).toThrow('认不出');
  expect(() => parseEdition(['December 18, 2026'], '2026-12-18')).toThrow('没找到');
});

test('FactSet 逐周:周五没有依次试周四、周三,点记发布前一天;已有的不重取;出错整体抛但进度留着', async () => {
  // 10-28(周三)之后第一个计价日是 10-29(周四),对应 10-30 那期;截止日若就是周四,那期不重复
  expect(fridaysAfter('2026-10-28', '2026-11-13')).toEqual(['2026-10-30', '2026-11-06', '2026-11-13']);
  expect(fridaysAfter('2026-10-29', '2026-11-06')).toEqual(['2026-11-06']);
  expect(fridaysAfter('2026-12-17', '2026-12-18')).toEqual([]);

  const asked: string[] = [];
  let limited = true;
  const edition = async (d: string) => {
    asked.push(d);
    if (d === '2026-11-13' && limited) throw new Error('429');
    return ({ '2026-10-30': 19, '2026-11-04': 18.5, '2026-11-13': 18 } as Record<string, number>)[d] ?? null;
  };
  const now = new Date('2026-11-14T00:00:00Z');
  await expect(fetchFactsetPe('2026-10-28', [], now, edition)).rejects.toThrow('429');
  limited = false;
  asked.length = 0;
  expect(await fetchFactsetPe('2026-10-28', [], now, edition)).toEqual([
    { date: '2026-10-29', value: 19 },
    { date: '2026-11-03', value: 18.5 },
    { date: '2026-11-12', value: 18 },
  ]);
  expect(asked).toEqual(['2026-11-13']);

  // 最后一期是周三发的(计价日周二):当周的周五不再问
  asked.length = 0;
  await fetchFactsetPe('2026-10-28', [{ date: '2026-11-17', value: 17 }], new Date('2026-11-21T00:00:00Z'), edition);
  expect(asked).toEqual([]);
});

test('ERP:盈利收益率减当日或之前最近的利率;接缝只在前段之后', () => {
  const fed = [
    { date: '2026-09-30', value: 20 },
    { date: '2026-10-28', value: 20 },
  ];
  const { pe, tail, switchAt } = splicePe(fed, [
    { date: '2026-10-22', value: 19 },
    { date: '2026-10-29', value: 16 },
  ]);
  expect(tail).toEqual([{ date: '2026-10-29', value: 16 }]);
  expect(switchAt).toEqual([{ date: '2026-10-29', value: 1 }]);
  expect(forwardErp(pe, [{ date: '2026-10-27', value: 4 }])).toEqual([
    { date: '2026-10-28', value: 1 },
    { date: '2026-10-29', value: 2.25 },
  ]);
});

test('休市日挪到之前的交易日;指数还没更新到的那天、早于指数首日的都不动', () => {
  const days = ['2026-11-24', '2026-11-25', '2026-11-27'];
  const at = (date: string) => snapToTradingDays([{ date, value: 1 }], days)[0].date;
  expect(['2026-11-26', '2026-11-25', '2026-11-30', '2026-10-30'].map(at)).toEqual([
    '2026-11-25',
    '2026-11-25',
    '2026-11-30',
    '2026-10-30',
  ]);
});

test('TIPS 早年段:1999-01 ~ 2002-12 逐月各一点、升序,不越过财政部曲线的首年', () => {
  const months = Array.from({ length: 48 }, (_, i) => new Date(Date.UTC(1999, i, 1)).toISOString().slice(0, 7));
  expect(TIPS_10Y_1999_2002.map((p) => p.date.slice(0, 7))).toEqual(months);
  // 2000-01 灰线触底约 −0.19(市盈率 24.3 附近)
  expect(TIPS_10Y_1999_2002.find((p) => p.date === '2000-01-31')?.value).toBe(4.3);
});
