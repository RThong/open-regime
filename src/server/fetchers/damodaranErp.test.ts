import { expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { parseErpXlsx } from './damodaranErp';

// 最小 xlsx:workbook(可选 1904 日期系统)+ 一张「Historical ERP」+ 共享字符串
function xlsx(rows: string, { date1904 = true, header = 'ERP (T12 m with sustainable payout)' } = {}): ArrayBuffer {
  const zip = zipSync({
    'xl/workbook.xml': strToU8(
      `<workbook><workbookPr date1904="${date1904 ? 1 : 0}"/><sheets><sheet name="Historical ERP" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(`<sst><si><t>Start of month</t></si><si><t>${header}</t></si></sst>`),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="I1" t="s"><v>1</v></c></row>${rows}</sheetData></worksheet>`,
    ),
  });
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
}

// 1904 系统的 44895 = 2026-12-01(实际文件末行,值 4.62%);I 列空的行跳过
const ROWS =
  '<row r="2"><c r="A2"><v>44865</v></c><c r="I2"/></row>' +
  '<row r="3"><c r="A3"><v>44865</v></c><c r="I3"><f>X</f><v>0.0441</v></c></row>' +
  '<row r="4"><c r="A4"><v>44895</v></c><c r="I4"><v>4.6199999999999998E-2</v></c></row>';

test('1904 日期系统换算 + I 列转成百分数,空格跳过', () => {
  expect(parseErpXlsx(xlsx(ROWS))).toEqual([
    { date: '2026-11-01', value: 4.41 },
    { date: '2026-12-01', value: 4.62 },
  ]);
});

test('按 1900 系统读会早 4 年、落不到月初 → 抛错(防日期系统被改掉)', () => {
  expect(() => parseErpXlsx(xlsx(ROWS, { date1904: false }))).toThrow('数据异常');
});

test('I 列表头不是这个口径 → 抛错,不静默换列', () => {
  expect(() => parseErpXlsx(xlsx(ROWS, { header: 'ERP (T12m)' }))).toThrow('表头变了');
});
