import { describe, expect, it } from 'bun:test';
import { strToU8, zlibSync } from 'fflate';
import { JSCC_OIS_TENORS, parseJsccOisPdf, parseJsccPage } from './jsccOis';

type Row = [tenor: string, value: string, unit?: string];

// 数是编造的(源禁止再分发);结构照 2026-12-29 真实 PDF:每格一个 BT…ET,数字拆成带字距的多段
function RATE(i: number) {
  return (i / 10 - 0.2).toFixed(5);
}
const ROWS: Row[] = JSCC_OIS_TENORS.map((t, i) => [t, RATE(i)]);

function cell(x: number, y: number, text: string) {
  const parts = [...text].map((c) => `(${c.replace(/[()\\]/g, '\\$&')})`).join('-11');
  return `BT\n/F1 4.44 Tf\n1 0 0 1 ${x} ${y} Tm\n0 g\n0 G\n[${parts}] TJ\nET\n`;
}

type Opts = { rows?: Row[]; head?: string; date?: string; shared?: boolean };

/** 左栏 OIS + 右边一栏 TIBOR(期限名有重合,不能串进来)。shared = 换成共用期限列、TIBOR 数值排在 OIS 前。 */
function pdf({ rows = ROWS, head = 'JPY OIS', date = '2026/12/29', shared = false }: Opts = {}): Uint8Array {
  const oisX = shared ? 290 : 223.46;
  const tiborX = shared ? 223.46 : 354;
  const body = rows
    .map(([tenor, value, unit = '%'], i) => {
      const y = 494 - i * 6.5;
      const ois = cell(oisX, y, value) + cell(oisX + 26.8, y, unit);
      const tibor = cell(tiborX, y, '9.99999') + cell(tiborX + 26.8, y, '%');
      return cell(213 - tenor.length, y, tenor) + ois + tibor + (shared ? '' : cell(328, y - 0.36, tenor));
    })
    .join('');
  const content = cell(722, 520, date) + cell(oisX + 2.4, 504, head) + cell(tiborX, 506, 'JPY 3M TIBOR') + body;
  const bytes = (s: string) => strToU8(s, true);
  const parts = [
    bytes('%PDF-1.7\n1 0 obj\n<</Filter/DCTDecode>>\nstream\nnot-zlib\nendstream\nendobj\n'),
    bytes('2 0 obj\n<</Filter/FlateDecode>>\nstream\r\n'),
    zlibSync(bytes(content)),
    bytes('\r\nendstream\nendobj\n'),
  ];

  return new Uint8Array(parts.flatMap((p) => [...p]));
}

function replaced(tenor: string, row: Row): Row[] {
  return ROWS.map((r) => (r[0] === tenor ? row : r));
}

describe('parseJsccPage', () => {
  const page = (file: string) => `<a href="/jscc/x-att/irs_toukei_nitiji_20261229.xlsx"></a>
    <a href="/jscc/x-att/${file}" target="_blank">`;

  it('取 SettlementRates 链接(不是清算统计表)和文件名日期', () => {
    expect(parseJsccPage(page('SettlementRates_20261229.pdf'))).toEqual({
      url: 'https://www.jpx.co.jp/jscc/x-att/SettlementRates_20261229.pdf',
      date: '2026-12-29',
    });
  });

  it('没有链接 / 日期不存在 → 抛', () => {
    expect(() => parseJsccPage(page('Other_20261229.pdf'))).toThrow('找不到');
    expect(() => parseJsccPage(page('SettlementRates_20260231.pdf'))).toThrow('日期不对');
  });
});

describe('parseJsccOisPdf', () => {
  it('35 档都取 OIS 那栏,负利率照收,不串到右边的 TIBOR', () => {
    const { date, rates } = parseJsccOisPdf(pdf());

    expect(date).toBe('2026-12-29');
    expect(Object.keys(rates)).toHaveLength(35);
    expect(rates['1D']).toBe(-0.2);
    expect(rates['1M']).toBe(Number(RATE(4)));
    expect(rates['40Y']).toBe(Number(RATE(34)));
  });

  it('页脚说明里的「9M」落在同一栏也不算一行', () => {
    expect(parseJsccOisPdf(pdf({ rows: [...ROWS, ['9M', 'DTIBOR', 'x']] }))).toEqual(parseJsccOisPdf(pdf()));
  });

  it('版式改成共用期限列、TIBOR 排在 OIS 前:照表头取列,够不着期限就抛,不把 TIBOR 当 OIS', () => {
    expect(() => parseJsccOisPdf(pdf({ shared: true }))).toThrow('1D 应恰好一行「数 + %」,实际 0');
  });

  it('表头改名 / 日期不存在 → 抛', () => {
    expect(() => parseJsccOisPdf(pdf({ head: 'JPY TONA' }))).toThrow('表头');
    expect(() => parseJsccOisPdf(pdf({ date: '2026/2/31' }))).toThrow('日期不对');
  });

  it('源多加一档不影响已有的', () => {
    expect(parseJsccOisPdf(pdf({ rows: [...ROWS, ['50Y', '3.60000']] }))).toEqual(parseJsccOisPdf(pdf()));
  });

  it('缺档 / 重复 / 单位变了 / 不是数 / 不是 PDF → 抛', () => {
    expect(() => parseJsccOisPdf(pdf({ rows: ROWS.filter(([t]) => t !== '6M') }))).toThrow(
      '6M 应恰好一行「数 + %」,实际 0',
    );
    expect(() => parseJsccOisPdf(pdf({ rows: [...ROWS, ['1Y', '1.00000']] }))).toThrow(
      '1Y 应恰好一行「数 + %」,实际 2',
    );
    expect(() => parseJsccOisPdf(pdf({ rows: replaced('1Y', ['1Y', '1.00000', 'bp']) }))).toThrow(
      '1Y 应恰好一行「数 + %」,实际 0',
    );
    expect(() => parseJsccOisPdf(pdf({ rows: replaced('1Y', ['1Y', '-']) }))).toThrow('1Y 应恰好一行「数 + %」,实际 0');
    expect(() => parseJsccOisPdf(strToU8('<html>404</html>'))).toThrow('表头');
  });
});
