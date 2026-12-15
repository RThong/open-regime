import { describe, expect, it } from 'bun:test';
import { parseSaxoFxo } from './saxoFxo';

// 按 2026-12-15 真实页面的结构缩写(两个货币对)
const HEAD = '<TH>1w</TH><TH>1m</TH><TH>3m</TH><TH>6m</TH><TH>9m</TH><TH>1y</TH>';
const EUR_ATM = ['7.35 (+0.2)', '6.34 (+0.19)', '6.27 (+0.07)', '6.49 (+0.09)', '6.5 (+0.1)', '6.5 (+0.05)'];
const JPY_ATM = ['7.75 (+0.16)', '6.82 (0)', '7.3 (-0.07)', '7.79 (+0.02)', '7.97 (+0.03)', '8.11 (+0.04)'];
const EUR_RR = ['-0.52 (-0.09)', '-0.52 (-0.06)', '-0.55 (+0.02)', '-0.66 (-0.01)', '-0.64 (0)', '-0.63 (+0.02)'];
const JPY_RR = ['-1.15 (+0.01)', '-1.45 (+0.02)', '-1.44 (0)', '-1.11 (-0.02)', '-0.79 (-0.01)', '-0.57 (-0.01)'];

function row(pair: string, cells: string[], pairClass = 'volPair') {
  return `<tr ><td></td><td class="${pairClass}">${pair}</td><td class="spot">162.03 (0.09%)</td>${cells
    .map((c) => `<TD style="background:#FFFFFF;color:#000000">${c}</TD>`)
    .join('')}</tr>`;
}

function table(head: string, rows: string[]) {
  return `<table class="volTable"><tr class="volHeader"><th class="leftHeader"></th><th class="pair">Pair</th>${head}</tr>
	${rows.join('\n')}
	</table>`;
}

function page({
  head = HEAD,
  date = '15 Dec 2026, 1230 GMT',
  atm = [row('EURUSD', EUR_ATM), row('USDJPY', JPY_ATM)],
  rr = [row('EURUSD', EUR_RR), row('USDJPY', JPY_RR)],
} = {}) {
  return `<div class="blogTitle">
		${date}
	</div>
	<div class="mainTitle">ATM VOLATILITIES</div>${table(head, atm)}
	<div class="mainTitle">
        25-DELTA RISK REVERSAL
    </div>${table(HEAD, rr)}
	<div class="pinSection"><div class="mainTitle">
			MARKET PIN RISK</div><table><tr><th>Tuesday</th></tr><tr><td><div class="prices"></div></td></tr></table></div>`;
}

describe('parseSaxoFxo', () => {
  it('页头日期 + 两张表按期限对齐,即期格与变动括号都不进值', () => {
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
    expect([...r.rr25.keys()]).toEqual(['EURUSD', 'USDJPY']);
  });

  it('个位数日期补零', () => {
    expect(parseSaxoFxo(page({ date: '5 Jan 2027, 1230 GMT' })).date).toBe('2027-01-05');
  });

  it('页头日期不对 / 不存在的日期 → 抛,不顺延到别的日子', () => {
    expect(() => parseSaxoFxo(page({ date: '2026-12-15' }))).toThrow('页头日期');
    expect(() => parseSaxoFxo(page({ date: '31 Feb 2026, 1230 GMT' }))).toThrow('页头日期');
  });

  it('表头期限变了 / 某行多一格非数 / 少一格 → 抛,不悄悄错位', () => {
    expect(() => parseSaxoFxo(page({ head: HEAD.replace('9m', '2y') }))).toThrow('表头期限变了');
    expect(() => parseSaxoFxo(page({ atm: [row('EURUSD', EUR_ATM), row('USDJPY', [...JPY_ATM, 'N/A'])] }))).toThrow(
      'USDJPY 行报价格不是 6 个数',
    );
    expect(() => parseSaxoFxo(page({ atm: [row('EURUSD', EUR_ATM), row('USDJPY', JPY_ATM.slice(1))] }))).toThrow(
      '不是 6 个数',
    );
  });

  it('某行认不出 / 缺 USDJPY / 重复行 / 两表货币对不一致 → 抛,不悄悄漏存', () => {
    // 货币对那格 class 变了照样认(按内容认),即期格 class 变了才认不出
    expect(
      parseSaxoFxo(page({ atm: [row('EURUSD', EUR_ATM, 'volPair updated'), row('USDJPY', JPY_ATM)] })).atm.size,
    ).toBe(2);
    expect(() =>
      parseSaxoFxo(
        page({ atm: [row('EURUSD', EUR_ATM).replace('class="spot"', 'class="px"'), row('USDJPY', JPY_ATM)] }),
      ),
    ).toThrow('认不出');
    expect(() => parseSaxoFxo(page({ atm: [row('EURUSD', EUR_ATM)], rr: [row('EURUSD', EUR_RR)] }))).toThrow(
      '没有 USDJPY',
    );
    expect(() =>
      parseSaxoFxo(page({ atm: [row('EURUSD', EUR_ATM), row('USDJPY', JPY_ATM), row('USDJPY', JPY_ATM)] })),
    ).toThrow('重复');
    expect(() => parseSaxoFxo(page({ rr: [row('USDJPY', JPY_RR)] }))).toThrow('两张表货币对不一致');
  });
});
