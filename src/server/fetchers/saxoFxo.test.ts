import { describe, expect, it } from 'bun:test';
import { parseSaxoFxo } from './saxoFxo';

// 按 2026-12-15 真实页面的结构缩写(两个货币对)
const HEAD = '<TH>1w</TH><TH>1m</TH><TH>3m</TH><TH>6m</TH><TH>9m</TH><TH>1y</TH>';
function row(pair: string, cells: string[]) {
  return `<tr ><td></td><td class="volPair">${pair}</td><td class="spot">1 (0%)</td>${cells
    .map((c) => `<TD style="background:#FFFFFF;color:#000000">${c}</TD>`)
    .join('')}</tr>`;
}

function page({ head = HEAD, date = '15 Dec 2026, 1230 GMT', usdjpyAtm = true } = {}) {
  return `<div class="blogTitle">
		${date}
	</div>
	<div class="mainTitle">ATM VOLATILITIES</div><table>${head}
	${row('EURUSD', ['7.35 (+0.2)', '6.34 (+0.19)', '6.27 (+0.07)', '6.49 (+0.09)', '6.5 (+0.1)', '6.5 (+0.05)'])}
	${usdjpyAtm ? row('USDJPY', ['7.75 (+0.16)', '6.82 (0)', '7.3 (-0.07)', '7.79 (+0.02)', '7.97 (+0.03)', '8.11 (+0.04)']) : ''}
	</table>
	<div class="mainTitle">
        25-DELTA RISK REVERSAL
    </div><table>${HEAD}
	${row('USDJPY', ['-1.15 (+0.01)', '-1.45 (+0.02)', '-1.44 (0)', '-1.11 (-0.02)', '-0.79 (-0.01)', '-0.57 (-0.01)'])}
	</table>
	<div class="pinSection"><div class="mainTitle">
			MARKET PIN RISK</div></div>`;
}

describe('parseSaxoFxo', () => {
  it('页头日期 + 两张表按期限对齐,变动括号不进值', () => {
    const r = parseSaxoFxo(page());

    expect(r.date).toBe('2026-12-15');
    expect(r.atm.get('USDJPY')).toEqual({ '1w': 7.75, '1m': 6.82, '3m': 7.3, '6m': 7.79, '9m': 7.97, '1y': 8.11 });
    expect(r.atm.get('EURUSD')?.['1m']).toBe(6.34);
    expect(r.rr25.get('USDJPY')).toEqual({
      '1w': -1.15,
      '1m': -1.45,
      '3m': -1.44,
      '6m': -1.11,
      '9m': -0.79,
      '1y': -0.57,
    });
    // 风险逆转表在 PIN RISK 前截断,没串进别的段
    expect([...r.rr25.keys()]).toEqual(['USDJPY']);
  });

  it('个位数日期补零', () => {
    expect(parseSaxoFxo(page({ date: '5 Jan 2027, 1230 GMT' })).date).toBe('2027-01-05');
  });

  it('表头期限变了 / 缺 USDJPY / 页头日期不对 → 抛,不悄悄错位', () => {
    expect(() => parseSaxoFxo(page({ head: HEAD.replace('9m', '2y') }))).toThrow('表头期限变了');
    expect(() => parseSaxoFxo(page({ usdjpyAtm: false }))).toThrow('没有 USDJPY');
    expect(() => parseSaxoFxo(page({ date: '2026-12-15' }))).toThrow('页头日期');
  });
});
