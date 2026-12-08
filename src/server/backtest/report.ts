// 回测结果 → 固定格式的文本报告。口径头每次都打,看结果不用回头翻代码。纯函数。
import type { BacktestResult, Run } from './backtest';
import { type Exec, EXECS, type Weights } from './engine';
import { fillsPerYear, metrics, periodsPerYear, segment } from './metrics';
import type { AnyStrategy } from './strategies/types';

const EXEC_DESC: Record<Exec, string> = {
  close: '信号当天收盘价成交(盘中估算、收盘前下单)',
  nextClose: '下一根收盘价成交(只看前一天看板)',
};
const SEGMENTS = [
  { label: '2018 起', from: '2018-01-01' },
  { label: '2022 起', from: '2022-01-01' },
];
const RECENT_FILLS = 15;

function pct(x: number) {
  return `${(x * 100).toFixed(1)}%`;
}

// 中日文按两格宽对齐
function width(s: string) {
  return [...s].reduce((w, c) => w + ((c.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1), 0);
}
function table(rows: string[][]): string[] {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => width(r[i] ?? ''))));
  return rows.map((r) =>
    r
      .map((c, i) => c + ' '.repeat(widths[i] - width(c)))
      .join('  ')
      .trimEnd(),
  );
}

function weights(w: Weights) {
  const parts = Object.entries(w)
    .filter(([, v]) => Math.abs(v) > 1e-9)
    .map(([a, v]) => `${a} ${pct(v)}`);
  return parts.length ? parts.join(' + ') : '现金';
}

function mainRow(r: Run): string[] {
  const m = metrics(r.equity);
  const multiple = r.equity[r.equity.length - 1].value / r.equity[0].value;
  return [
    r.name,
    r.exec,
    `×${multiple.toFixed(2)}`,
    pct(m.cagr),
    pct(m.mdd),
    m.sharpe.toFixed(2),
    m.sortino.toFixed(2),
    m.calmar.toFixed(2),
    fillsPerYear(r.fills, r.equity).toFixed(1),
  ];
}

function segCell(r: Run, from: string): string {
  const seg = segment(r.equity, from);
  if (!seg) return '无数据';
  const m = metrics(seg);
  return `×${(seg[seg.length - 1].value / seg[0].value).toFixed(2)} / ${pct(m.cagr)} / ${pct(m.mdd)}`;
}

export function formatReport(s: AnyStrategy, res: BacktestResult, extra: { code: string; fetchedAt: string }): string {
  const eq = res.benchmark[0].equity;
  const all = [...res.benchmark, ...res.runs];
  const bad = res.pit.filter((p) => p.mismatches.length);
  const checked = res.pit.reduce((n, p) => n + p.checked, 0);
  const lags = EXECS.map((e) => `  ${e} = ${EXEC_DESC[e]}`).join('\n');
  // 样本外从定稿日次日算起(定稿当天的收盘可能已经看过);分段和下面的提示用同一个起点
  const oosFrom = new Date(Date.parse(s.decidedAt) + 86_400_000).toISOString().slice(0, 10);
  const afterDecided = eq.some((e) => e.date >= oosFrom);

  const head = [
    `策略:${s.name}(${s.id} v${s.version},参数定稿 ${s.decidedAt})`,
    `区间:${eq[0].date} → ${eq[eq.length - 1].date} · ${eq.length} 根 · 年化按每年 ${periodsPerYear(eq).toFixed(1)} 根`,
    `成本:单边 ${s.costBps}bp,按实际买卖金额;现金收益按 0;Sharpe / Sortino 无风险利率按 0`,
    '记账:只在目标权重变化那天调仓,之间持仓随价格漂移;期末没成交的指令不计',
    `成交(两档并排,不是严格上下限):\n${lags}`,
    `时点校验(${res.strict ? '逐日' : '抽查:换仓日前后 + 等距'}):${res.pit.length} 个变体共 ${checked} 个截断日,` +
      (bad.length ? `❌ ${bad.length} 个变体不一致` : '未发现不一致(不等于证明无前视,见 lookahead.ts)'),
    '输入:',
    ...Object.entries(s.inputs).map(([k, v]) => `  ${k}:${v}`),
    ...(s.notes?.length ? ['说明:', ...s.notes.map((n) => `  ${n}`)] : []),
    `代码 ${extra.code} · 取数 ${extra.fetchedAt}`,
  ];
  if (bad.length) {
    const lines = bad.flatMap((p) =>
      p.mismatches.slice(0, 5).map((m) => `  ${p.variant} ${m.date}:全量 ${m.full} ≠ 截断 ${m.pit}`),
    );
    return [...head, '', '时点校验不通过,不出结果:', ...lines].join('\n');
  }

  const main = table([
    ['变体', '成交', '净值倍数', 'CAGR', '最大回撤', 'Sharpe', 'Sortino', 'Calmar', '换仓/年'],
    ...all.map(mainRow),
  ]);
  const segHead = ['变体', '成交', '全样本', ...SEGMENTS.map((g) => g.label), `定稿后(${oosFrom} 起)`];
  const seg = table([
    segHead,
    ...all.map((r) => [
      r.name,
      r.exec,
      segCell(r, eq[0].date),
      ...SEGMENTS.map((g) => segCell(r, g.from)),
      segCell(r, oosFrom),
    ]),
  ]);
  // 换仓明细看主变体(参数网格的基准变体;没有网格就第一个)
  const mainName = s.grid?.base ?? s.variants[0]?.name;
  const first = res.runs.find((r) => r.exec === 'close' && r.name === mainName);
  const fills = first
    ? table([
        ['信号日', '成交日', '换仓前', '换仓后', '原因'],
        ...first.fills
          .slice(-RECENT_FILLS)
          .map((f) => [f.signalDate, f.date, weights(f.from), weights(f.to), f.why ?? '']),
      ])
    : [];
  const grid = res.grid
    ? table([
        [s.grid?.label ?? '', ...res.grid[0].runs.map((r) => `${r.exec} CAGR / 最大回撤`)],
        ...res.grid.map((g) => [
          String(g.value),
          ...g.runs.map((r) => `${pct(metrics(r.equity).cagr)} / ${pct(metrics(r.equity).mdd)}`),
        ]),
      ])
    : [];

  return [
    ...head,
    '',
    '── 全部变体 ──',
    ...main,
    '',
    '── 分段(净值倍数 / CAGR / 段内最大回撤;同一次连续运行里截,不重新起跑)──',
    ...seg,
    ...(afterDecided ? [] : [`(定稿日 ${s.decidedAt} 之后还没有数据:目前没有样本外表现)`]),
    '',
    `── 最近 ${RECENT_FILLS} 次换仓(${first?.name ?? ''},close)──`,
    ...fills,
    ...(grid.length ? ['', `── 参数敏感性(在「${s.grid?.base}」上扫 ${s.grid?.label})──`, ...grid] : []),
  ].join('\n');
}
