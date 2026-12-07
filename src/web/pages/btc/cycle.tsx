// 「BTC › 周期」tab:页头 主阶段 + 标签 + 仓位(研究候选),下面各维度当前读数表;
// 图上 BTC 价格叠仓位背景 + 阶段细带,下一格综合分走势。判定都在 shared/indicators/btcCycle,这里只取数和摆放。
import { useMemo } from 'react';
import type { Interval } from '../../hooks/interval';
import { cn } from '../../lib/utils';
import type { ChartDoc } from '../../views/chartDoc/chartDoc';
import { DocChart } from '../../views/chartDoc/DocChart';
import { requestKey, type SeriesRequest, useSeriesData } from '../../views/chartDoc/useSeriesData';
import {
  btcCycle,
  CYCLE,
  type CycleRow,
  daysInStage,
  type Position,
  type Stage,
  type Tag,
} from '../../../shared/indicators/btcCycle';
import { liquidityMarginal } from '../../../shared/indicators/liquidityMarginal';

const BTC = 'btc';

export const BTC_CYCLE_DOC: ChartDoc = {
  v: 1,
  panes: [
    {
      id: 'price',
      stretch: 1,
      scales: [{ id: 'right', side: 'right', log: true }],
      layers: [
        { id: 'lc', series: BTC, scale: 'right', color: '#f59e0b', title: 'BTC', render: { kind: 'candle' } },
        { id: 'ly', series: BTC, scale: 'right', color: '#737373', title: 'BTC 周期', indicator: { id: 'btcCycle' } },
      ],
      desc: [
        '整格背景 = 仓位(研究候选):绿 = 满仓、黄 = 半仓、灰 = 空仓;底部细带 = 主阶段(生效):绿 = 上升、黄 = 趋势破坏、红 = 下跌。',
        `主阶段只看趋势:趋势票 ≥ 2 = 上升;≤ 1 且距 365 天最高收盘回撤浅于 ${CYCLE.ddDown * 100}% = 趋势破坏,深于它 = 下跌。新阶段连续 ${CYCLE.confirm} 天才生效。`,
        '',
        '⚠️ 2014 起各阶段第一天往后看(只算窗口完整的;对照:任一天 90 天后中位 +6%):',
        '上升 22 段,90 天后中位 +9%、180 天 +25%;趋势破坏 10 段,+30% / +38%(多是牛市回调,2025-10 破位初期也在这里,别读成「该卖」);下跌 17 段,−5% / −17%,63% 的段 90 天内再跌超 20%。段数少,只能看方向。',
        '⚠️ 2021-11 的顶漏了:顶日三票全在、流动性中性、没有过热,一直满仓到 12 月才撤。不为这一个顶加专门规则(会过拟合)。',
        '底色只在日线画。',
      ].join('\n'),
    },
    {
      id: 'score',
      stretch: 0.5,
      scales: [{ id: 'right', side: 'right' }],
      layers: [
        {
          id: 'ls',
          series: BTC,
          scale: 'right',
          color: '#737373',
          title: '综合分',
          indicator: { id: 'btcCycleScore' },
        },
      ],
      desc: [
        '综合分 = 趋势票(0 ~ 3:收盘 > 200 日均线、周 MACD DIF > DEA、1 年夏普 > 0)+ 流动性净分(−3 ~ +2,见「流动性 › 边际」)− 过热扣 1。',
        '≥ 2 满仓、= 1 半仓、≤ 0 空仓。估值低 / 恐慌不加分:回测里拿它们加仓会接飞刀(2018 ~ 19 净值 0.62 → 0.35)。',
        '',
        '⚠️ 研究候选,不是交易建议。2018 起回测(次日生效、单边手续费 0.1%、流动性按实际发布日、链上晚一天):年化 30%、最大回撤 −64%,买入持有 15% / −81%。',
        '⚠️ 对门槛敏感:仓位门槛各降 / 升 1 分,年化 34% / 18%;过热扣分和「G 只计紧」都没有在各个子区间一致胜出。2025 这轮:09-18 撤半(117k)、10-16 撤完(108k)。',
        '⚠️ 组合方式是看过 2025 顶之后定的,链上 / 恐贪用的是今天的历史快照(源头会重算),都不算样本外。',
      ].join('\n'),
    },
  ],
};

const LEGS = {
  sharpe: 'btcSharpe1y',
  aviv: 'btcAviv',
  loss: 'btcRealizedLoss',
  fng: 'cryptoFng',
  reserves: 'reserves',
  repo: 'repoUsage',
  sofr: 'sofr',
  iorb: 'iorb',
  y1: 'ust1y',
  y10: 'dgs10',
};
// weekends:BTC 7×24,周线按周日收盘切、200 日均线按日历日,去了周末就全错(工作日序列带上也无妨)
const REQ = { shift: 0, daily: true, weekends: true } as const;
const REQS: SeriesRequest[] = [...Object.values(LEGS), BTC].map((series) => ({ series, ...REQ }));

function useCycleRows(): CycleRow[] {
  const { points } = useSeriesData(REQS, '1D');

  return useMemo(() => {
    const leg = (id: string) =>
      (points[requestKey({ series: id, ...REQ })] ?? []).map((p) => ({ date: p.time, value: p.value }));
    const liq = liquidityMarginal({
      reserves: leg(LEGS.reserves),
      repo: leg(LEGS.repo),
      sofr: leg(LEGS.sofr),
      iorb: leg(LEGS.iorb),
      y1: leg(LEGS.y1),
      y10: leg(LEGS.y10),
    });

    return btcCycle({
      btc: leg(BTC),
      sharpe: leg(LEGS.sharpe),
      aviv: leg(LEGS.aviv),
      loss: leg(LEGS.loss),
      fng: leg(LEGS.fng),
      liq,
    });
  }, [points]);
}

const STAGE_CLS: Record<Stage, string> = {
  上升: 'bg-green-500/20 text-green-400',
  趋势破坏: 'bg-amber-500/20 text-amber-400',
  下跌: 'bg-red-500/20 text-red-400',
};
const TAG_CLS: Record<Tag, string> = {
  过热: 'bg-red-500/20 text-red-400',
  流动性红: 'bg-red-500/20 text-red-400',
  低估: 'bg-green-500/20 text-green-400',
  投降: 'bg-sky-500/20 text-sky-300',
};
const POS_LABEL: Record<Position, { text: string; cls: string }> = {
  1: { text: '满仓', cls: 'bg-green-500/20 text-green-400' },
  0.5: { text: '半仓', cls: 'bg-amber-500/20 text-amber-400' },
  0: { text: '空仓', cls: 'bg-neutral-500/20 text-neutral-300' },
};

function Pill({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={cn('rounded px-1.5 py-0.5 text-sm font-medium', cls)}>{children}</span>;
}

function signed(x: number, digits = 0) {
  return `${x > 0 ? '+' : ''}${x.toFixed(digits)}`;
}

function pct(x: number) {
  return `${signed(x * 100)}%`;
}

function Header({ rows }: { rows: CycleRow[] }) {
  const last = rows.at(-1);
  if (!last?.stage) return null;
  const { votes, liq, score, pos } = last;
  const nVotes = votes ? Object.values(votes).filter(Boolean).length : undefined;
  const hot = Object.values(last.hot).some(Boolean);
  // 原始与生效不同 = 待确认(连续 3 天才生效)
  const pendingStage = last.rawStage && last.rawStage !== last.stage ? `今天原始:${last.rawStage}(待确认)` : '';
  const pendingTags = [
    ...last.rawTags.filter((t) => !last.tags.includes(t)).map((t) => `+${t}`),
    ...last.tags.filter((t) => !last.rawTags.includes(t)).map((t) => `−${t}`),
  ];
  const breakdown =
    score === undefined || nVotes === undefined || !liq
      ? '数据不足'
      : `综合分 ${score} = 趋势 ${nVotes} ${liq.net < 0 ? '−' : '+'} 流动性 ${Math.abs(liq.net)}${hot ? ' − 过热 1' : ''}`;

  return (
    <div className="shrink-0 px-3 pt-3 pb-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-xs text-neutral-500">主阶段</span>
        <Pill cls={STAGE_CLS[last.stage]}>{last.stage}</Pill>
        <span className="text-xs text-neutral-500">已持续 {daysInStage(rows)} 天</span>
        <span className="ml-2 text-xs text-neutral-500">标签</span>
        {last.tags.length ? (
          last.tags.map((t) => (
            <Pill key={t} cls={TAG_CLS[t]}>
              {t}
            </Pill>
          ))
        ) : (
          <span className="text-sm text-neutral-500">无</span>
        )}
        <span className="ml-2 text-xs text-neutral-500">仓位</span>
        {pos !== undefined && <Pill cls={POS_LABEL[pos].cls}>{POS_LABEL[pos].text}</Pill>}
        <span className="rounded border border-neutral-700 px-1 text-[10px] text-neutral-400">研究候选</span>
        <span className="text-sm text-neutral-300">{breakdown}</span>
      </div>
      <div className="mt-1 text-xs text-neutral-500">
        截至 {last.date}(UTC 日收盘;盘中会变)
        {pendingStage && ` · ${pendingStage}`}
        {pendingTags.length > 0 && ` · 今天原始标签 ${pendingTags.join(' ')}(待确认)`} ·
        阶段与标签只作描述,仓位只看趋势和流动性(过热扣 1)
      </div>
    </div>
  );
}

const HIT = 'text-red-400';
const OK = 'text-green-400';

function Mark({ on }: { on: boolean }) {
  return <span className={on ? OK : HIT}>{on ? '✓' : '✗'}</span>;
}

type Line = { name: string; cells: (r: CycleRow) => React.ReactNode };

const LINES: Line[] = [
  {
    name: '趋势 · 均线',
    cells: (r) =>
      r.ma !== undefined && (
        <>
          <Mark on={r.close > r.ma} /> 收盘 {Math.round(r.close)} vs 200 日均线 {Math.round(r.ma)}(
          {pct(r.close / r.ma - 1)})
        </>
      ),
  },
  {
    name: '趋势 · 周 MACD',
    cells: (r) =>
      r.week && (
        <>
          <Mark on={r.week.dif > r.week.dea} /> DIF {Math.round(r.week.dif)} vs DEA {Math.round(r.week.dea)}(截至周日{' '}
          {r.week.date})
        </>
      ),
  },
  {
    name: '趋势 · 1 年夏普',
    cells: (r) =>
      r.sharpe !== undefined && (
        <>
          <Mark on={r.sharpe > 0} /> {r.sharpe.toFixed(2)}(&gt; 0 算一票)
        </>
      ),
  },
  {
    name: '回撤',
    cells: (r) => (
      <>
        距 365 天最高收盘 {pct(r.dd)}(深于 {CYCLE.ddDown * 100}% = 下跌,只作描述)
      </>
    ),
  },
  {
    name: '流动性',
    cells: (r) =>
      r.liq && (
        <>
          净分 <span className={r.liq.net < 0 ? HIT : r.liq.net > 0 ? OK : ''}>{signed(r.liq.net)}</span>,{r.liq.reds}{' '}
          维紧(截至周三 {r.liq.date};净分 ≤ {CYCLE.liqRedNet} 或两维紧 = 流动性红)
        </>
      ),
  },
  {
    name: '过热(任一扣 1)',
    cells: (r) => (
      <>
        {[
          ['夏普', r.sharpe?.toFixed(2), `> ${CYCLE.sharpeHot}`, r.hot.sharpe],
          ['AVIV', r.aviv?.toFixed(2), `> ${CYCLE.avivHot}`, r.hot.aviv],
          ['周 RSI', r.week?.rsi?.toFixed(0), `> ${CYCLE.wRsiHot}`, r.hot.rsi],
          ['恐贪', r.fng?.toFixed(0), `≥ ${CYCLE.fngHot}`, r.hot.fng],
        ].map(([name, v, th, on]) => (
          <span key={String(name)} className={cn('mr-3', on && HIT)}>
            {name} {v ?? '—'}({th})
          </span>
        ))}
      </>
    ),
  },
  {
    name: '低估 / 投降',
    cells: (r) => (
      <>
        <span className={cn('mr-3', r.aviv !== undefined && r.aviv < CYCLE.avivCheap && OK)}>
          AVIV {r.aviv?.toFixed(2) ?? '—'}(&lt; {CYCLE.avivCheap} = 低估)
        </span>
        <span className={cn('mr-3', r.loss !== undefined && r.loss > CYCLE.lossPanic && OK)}>
          已实现亏损 {r.loss?.toFixed(2) ?? '—'}%(&gt; {CYCLE.lossPanic}% = 投降)
        </span>
        <span className={cn(r.fng !== undefined && r.fng <= CYCLE.fngPanic && OK)}>
          恐贪 {r.fng?.toFixed(0) ?? '—'}(≤ {CYCLE.fngPanic} = 投降)
        </span>
        <span className="ml-3 text-neutral-500">不加分:拿来加仓会接飞刀</span>
      </>
    ),
  },
];

function DimTable({ rows }: { rows: CycleRow[] }) {
  const last = rows.at(-1);
  if (!last) return null;

  return (
    <div className="shrink-0 px-3 pt-2 pb-1 text-xs">
      <table className="w-full">
        <tbody>
          {LINES.map((l) => (
            <tr key={l.name} className="border-t border-neutral-800">
              <td className="w-32 py-1 text-neutral-400">{l.name}</td>
              <td className="text-neutral-300">{l.cells(last) || '数据不足'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 text-neutral-500">链上(AVIV、已实现亏损)取前一天的值:当天 UTC 那点是盘中值。</div>
    </div>
  );
}

export function BtcCycle({ interval }: { interval: Interval }) {
  const rows = useCycleRows();

  return (
    <div className="flex h-full flex-col">
      <Header rows={rows} />
      <DimTable rows={rows} />
      <div className="min-h-0 flex-1">
        <DocChart doc={BTC_CYCLE_DOC} interval={interval} />
      </div>
    </div>
  );
}
