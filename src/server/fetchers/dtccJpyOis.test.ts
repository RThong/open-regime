import { expect, it } from 'bun:test';
import { parseDtccJpyOis } from './dtccJpyOis';

const BASE = {
  'Dissemination Identifier': '1',
  'Original Dissemination Identifier': '',
  'Action type': 'NEWT',
  'Event type': 'TRAD',
  'Execution Timestamp': '2024-12-30T05:00:00Z',
  'Effective Date': '2025-01-07',
  'Expiration Date': '2026-01-07',
  'Fixed rate-Leg 1': '0.00522',
  'Fixed rate-Leg 2': '',
  'Other payment type': '',
  'UPI FISN': 'NA/Swap OIS JPY',
  'UPI Underlier Name': 'JPY-TONA-OIS Compound',
};

function csv(rows: Partial<typeof BASE>[]) {
  const line = (cells: string[]) => `"${cells.join('","')}"`;
  return [line(Object.keys(BASE)), ...rows.map((r) => line(Object.values({ ...BASE, ...r })))].join('\n');
}

it('收即期起息的 1Y / 10Y(跨年末 8 天也算);带前端费的旧仓位转让、老化合约、其它期限 / 品种剔掉', () => {
  const { trades } = parseDtccJpyOis(
    csv([
      {},
      {
        'Dissemination Identifier': '2',
        'Expiration Date': '2035-01-08',
        'UPI Underlier Name': 'JPY-TONA-OIS-COMPOUND',
      },
      { 'Dissemination Identifier': '3', 'Other payment type': 'UFRO' },
      { 'Dissemination Identifier': '4', 'Effective Date': '2024-10-07', 'Expiration Date': '2025-10-07' },
      { 'Dissemination Identifier': '5', 'Expiration Date': '2027-01-07' },
      { 'Dissemination Identifier': '6', 'UPI FISN': 'NA/Swap OIS USD' },
      { 'Dissemination Identifier': '7', 'UPI Underlier Name': 'JPY-TIBOR' },
    ]),
  );

  expect(trades.map((t) => [t.id, t.tenor, t.date])).toEqual([
    ['1', '1Y', '2024-12-30'],
    ['2', '10Y', '2024-12-30'],
  ]);
  expect(trades[0].rate).toBeCloseTo(0.522, 6);
});
