// 「流动性 › 边际」tab:顶部净分 6 格方块(一眼看现在)+ Q 水量 / G 分布 / P 水温三维当前表;
// 图上净分走势 + 三条历史色带,底下一格 BTC 价格只作对照(不叠背景)。
// 规格见 docs/liquidity-marginal-panel-handoff.md;判定都在 shared/indicators/liquidityMarginal,这里只取数和摆放。
import { useMemo } from 'react';
import type { Interval } from '../../hooks/interval';
import { cn } from '../../lib/utils';
import type { ChartDoc } from '../../views/chartDoc/chartDoc';
import { DocChart } from '../../views/chartDoc/DocChart';
import { requestKey, type SeriesRequest, useSeriesData } from '../../views/chartDoc/useSeriesData';
import {
  LIQ,
  lastChange,
  type LiqRow,
  type LiqState,
  liquidityMarginal,
  netScore,
  type ScoreStat,
  scoreHistory,
  weeksInNet,
  weeksInState,
} from '../../../shared/indicators/liquidityMarginal';

const SRC = 'reserves';
const BTC = 'btc';

function bandLayer(id: string, indicator: 'liqQ' | 'liqG' | 'liqP', title: string) {
  return {
    id,
    series: SRC,
    scale: 'right',
    color: '#737373',
    title,
    indicator: { id: indicator },
  };
}
const STATE_NOTE = [
  `整格背景 = 生效状态(新状态连续 ${LIQ.confirm} 周相同才生效),底部细带 = 本周原始信号;红 = 紧、灰 = 平、绿 = 松。`,
  '按周(周三)判定,铺到之后各营业日。⚠️ 底色只在日线画。',
].join('\n');

export const LIQUIDITY_MARGINAL: ChartDoc = {
  v: 1,
  panes: [
    {
      id: 'net',
      stretch: 0.7,
      scales: [{ id: 'right', side: 'right' }],
      layers: [{ id: 'ln', series: SRC, scale: 'right', color: '#737373', title: '净分', indicator: { id: 'liqNet' } }],
      desc: [
        '定义:净分 = Q、P 的生效状态(松 +1 / 紧 −1)+ G 只计紧(紧 −1,平 / 松都算 0),三维等权、不拟合权重,−3(三维都紧)… +2(Q、P 都松)。',
        '为什么 G 不计松:准备金充裕时 SOFR 天然压在 IORB 下、没人借回购,G 判松不带信息(2019-04 起近一半的周判松);G 由紧恢复照样让净分 +1。G 色带照旧显示松。',
        '看走势:往下 = 边际在收紧,往上 = 在放松。',
        '',
        '⚠️ 净分不等于双红:Q、G 紧而 P 松(降息 + 缩表,2025-09-17 ~ 10-08)净分只有 −1。双红看页头的「双红」标记,或三条色带是否同时变红。',
        '⚠️ 2019-04 起(G 从这时才有;页头「历史同分」按 2018 起算,数字会略有出入)(BTC 13 周后中位 / 跌超 10% 占比):−2 −13% / 59%,−1 +2%,0 +13%,+1 +13%,+2 +35%。各档单调,有分量的是两维同紧(−2)。',
        '⚠️ G 只计紧不是全面更好:2019 ~ 2021 灌水期 G 松确实对应 BTC 上涨,那几年旧口径(G 计松)表现更好;2022 起新口径更好。押的是「钱不富余」的环境。',
        '⚠️ 2019 ~ 2021 灌水期这格解释不了 BTC(秩相关约 −0.1):钱多到溢出时三维都在报「够」,市场跟的是增量快慢与长端利率,不在这里。',
        '−3 从没出现过。',
      ].join('\n'),
    },
    {
      id: 'q',
      stretch: 0.6,
      scales: [{ id: 'right', side: 'right' }],
      layers: [bandLayer('lq', 'liqQ', 'Q 水量')],
      desc: [
        '定义:Q 水量 = 准备金 13 周变化(蓝线,十亿美元)在过去 156 周的 13 周变化里的分位。',
        `分位 ≤ ${LIQ.qTight} = 紧,≥ ${LIQ.qLoose} = 松;要满 156 周历史才判。`,
        STATE_NOTE,
        '',
        '⚠️ 持续缩量会被滚动分位读成「平」(2022-11 准备金 13 周仍降约 100–120B,已落在第 31 分位):平 ≠ 收紧结束,看蓝线的实际变化量。',
        '⚠️ 季节性 TGA 回补没剔除(缴税日 / 季末)。',
      ].join('\n'),
    },
    {
      id: 'g',
      stretch: 0.6,
      scales: [{ id: 'right', side: 'right' }],
      layers: [bandLayer('lg', 'liqG', 'G 分布')],
      desc: [
        '定义:G 分布 = 回购市场有没有咬人。紫线 = 近 10 个营业日里普通日的 SOFR−IORB 均值(bp),灰线 = 它前 250 个营业日的中位数(中枢)。',
        `紧:近 10 个营业日里普通日有回购用量(≥ ${LIQ.gUse}B)≥ ${LIQ.gUseDays} 天,或均值高于中枢 > ${LIQ.gDev}bp;松:0 天有用量且均值低于中枢。`,
        '特殊日(不算普通日):每月最后 2 个、第 1 个营业日,15 号起头 2 个营业日(含缴税日)。',
        STATE_NOTE,
        '',
        '⚠️ 2019-04 起才有(SOFR 2018-04 起,中枢要 250 日)。2021-07-28 前 IORB 接的是同一利率的旧名 IOER;回购用量那时是联储主动投放、不是市场来借,不计,只按价差判。',
        '⚠️ IOER 时代(2018-06 ~ 2021-06)联储做过 6 次技术性调整,每次让价差机械跳 5bp(正好是判紧门槛):2019-05、2019-09 两次下调把 G 往紧推,2020-01、2021-06 两次上调往松推;IORB 起没有过。',
        '⚠️ 中枢会漂:持续高位后中枢被追上就不再报紧,所以两条线都看,别只看颜色。',
      ].join('\n'),
    },
    {
      id: 'p',
      stretch: 0.6,
      scales: [{ id: 'right', side: 'right' }],
      layers: [bandLayer('lp', 'liqP', 'P 水温')],
      desc: [
        '定义:P 水温(付鹏口径)= 美债 1Y 定趋势,10Y−1Y 只作风味。橙线 = 1Y 20 个营业日变化,青线 = 10Y−1Y 20 日变化(bp)。',
        `紧:1Y 上行 ≥ ${LIQ.pRate}bp(半次加息),或 1Y 没在降且 10Y−1Y 收窄 ≥ ${LIQ.pFlat}bp(熊平早期);松:1Y 下行 ≥ ${LIQ.pRate}bp。`,
        STATE_NOTE,
        '',
        '⚠️ 熊平早期在 1Y 零附近会跳:由长端下行主导、短端刚跨过 0,别读成「短端趋势已确立」。',
      ].join('\n'),
    },
    {
      id: 'btc',
      stretch: 1,
      scales: [{ id: 'right', side: 'right', log: true }],
      layers: [{ id: 'lb', series: BTC, scale: 'right', color: '#737373', title: 'BTC', render: { kind: 'line' } }],
      desc: 'BTC 价格(对数轴),只作对照:看上面几条色带变化前后它怎么走。页头「历史同分」也是拿它算的。',
    },
  ],
};

// 表也按日线原始点算(和色带同一份数据、同一个函数),不随页头周期聚合
const LEGS = { reserves: 'reserves', repo: 'repoUsage', sofr: 'sofr', iorb: 'iorb', y1: 'ust1y', y10: 'dgs10' };
const REQS: SeriesRequest[] = [...Object.values(LEGS), BTC].map((series) => ({ series, shift: 0, daily: true }));

const STATE_LABEL: Record<LiqState, { text: string; cls: string }> = {
  [-1]: { text: '紧', cls: 'bg-red-500/20 text-red-400' },
  0: { text: '平', cls: 'bg-neutral-500/20 text-neutral-300' },
  1: { text: '松', cls: 'bg-green-500/20 text-green-400' },
};

function signed(x: number, digits = 0) {
  return `${x > 0 ? '+' : ''}${x.toFixed(digits)}`;
}

function rawNote(x: { raw: LiqState; state: LiqState }) {
  return x.raw === x.state ? '' : `本周原始:${STATE_LABEL[x.raw].text}(待确认)· `;
}

const EVIDENCE: Record<'q' | 'g' | 'p', (r: LiqRow) => string | undefined> = {
  q: ({ q }) => q && `${rawNote(q)}13 周 Δ准备金 ${signed(q.d13)} 十亿(过去 156 周第 ${Math.round(q.pctl)} 分位)`,
  g: ({ g }) =>
    g &&
    `${rawNote(g)}近 10 个营业日 ${g.nOrd} 个普通日,${g.nUse} 天用回购;SOFR−IORB 普通日均值 ${g.mean.toFixed(1)}bp,中枢 ${g.median.toFixed(1)}bp(偏离 ${signed(g.dev, 1)})`,
  p: ({ p }) =>
    p &&
    `本周原始:${STATE_LABEL[p.raw].text}${p.flavor ? `(${p.flavor})` : ''}${p.raw === p.state ? '' : '(待确认)'} · 1Y 20 日 ${signed(p.chg)}bp,10Y−1Y ${signed(p.dsp)}bp`,
};

const DIMS = [
  { dim: 'q', name: 'Q 水量' },
  { dim: 'g', name: 'G 分布' },
  { dim: 'p', name: 'P 水温' },
] as const;

function useLiqData(): { rows: LiqRow[]; stats: Map<number, ScoreStat> } {
  const { points } = useSeriesData(REQS, '1D');

  return useMemo(() => {
    const raw = (id: string) => points[requestKey({ series: id, shift: 0, daily: true })] ?? [];
    const leg = (id: string) => raw(id).map((p) => ({ date: p.time, value: p.value }));
    const rows = liquidityMarginal({
      reserves: leg(LEGS.reserves),
      repo: leg(LEGS.repo),
      sofr: leg(LEGS.sofr),
      iorb: leg(LEGS.iorb),
      y1: leg(LEGS.y1),
      y10: leg(LEGS.y10),
    });

    return { rows, stats: scoreHistory(rows, leg(BTC)) };
  }, [points]);
}

const DIM_NAME = { q: 'Q', g: 'G', p: 'P' } as const;

function StateTable({ rows }: { rows: LiqRow[] }) {
  const last = rows[rows.length - 1];
  if (!last) return null;

  return (
    <div className="shrink-0 px-3 pt-2 pb-1 text-xs">
      <table className="w-full">
        <tbody>
          {DIMS.map(({ dim, name }) => {
            const s = last[dim]?.state;
            const weeks = weeksInState(rows, dim);
            return (
              <tr key={dim} className="border-t border-neutral-800">
                <td className="w-16 py-1 text-neutral-400">{name}</td>
                <td className="w-12">
                  {s !== undefined && (
                    <span className={cn('rounded px-1.5 py-0.5 font-medium', STATE_LABEL[s].cls)}>
                      {STATE_LABEL[s].text}
                    </span>
                  )}
                </td>
                <td className="w-28 text-neutral-400">{s !== undefined && `已持续 ${weeks} 周`}</td>
                <td className="text-neutral-300">{EVIDENCE[dim](last) ?? '数据不足'}</td>
              </tr>
            );
          })}
          <ChangeRow rows={rows} />
        </tbody>
      </table>
    </div>
  );
}

// 最近一次生效变化:哪维从什么变成什么(看接力:Q 紧→平 之后 P 平→紧)
function ChangeRow({ rows }: { rows: LiqRow[] }) {
  const c = lastChange(rows);
  if (!c) return null;
  const text = c.changes
    .map((x) => `${x.dim.toUpperCase()} ${STATE_LABEL[x.from].text}→${STATE_LABEL[x.to].text}`)
    .join(' + ');
  const weeks = rows.length - 1 - rows.findIndex((r) => r.date === c.date);

  return (
    <tr className="border-t border-neutral-800">
      <td className="py-1 text-neutral-400">最近变化</td>
      <td colSpan={2} className="text-neutral-400">
        {c.date}({weeks ? `${weeks} 周前` : '本周'})
      </td>
      <td className="text-neutral-300">{text}</td>
    </tr>
  );
}

// 6 格方块:−3 三维都紧 … +2 Q、P 都松(G 只计紧),当前那格点亮
const SCORE_CELLS = [
  { score: -3, label: '极紧', cls: 'bg-red-700' },
  { score: -2, label: '收紧', cls: 'bg-red-500' },
  { score: -1, label: '偏紧', cls: 'bg-red-300' },
  { score: 0, label: '中性', cls: 'bg-neutral-400' },
  { score: 1, label: '偏松', cls: 'bg-green-300' },
  { score: 2, label: '宽松', cls: 'bg-green-500' },
];

function pctText(x: number) {
  return `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;
}

function ScoreHeader({ rows, stats }: { rows: LiqRow[]; stats: Map<number, ScoreStat> }) {
  const last = rows[rows.length - 1];
  if (!last || !(last.q || last.g || last.p)) return null;
  const score = netScore(last);
  const st = stats.get(score);
  const dims = DIMS.map(({ dim }) => {
    const s = last[dim]?.state;
    return `${DIM_NAME[dim]} ${s === undefined ? '—' : STATE_LABEL[s].text}`;
  }).join(' · ');
  // 风味跟本周原始走:生效与原始不同(如生效紧、本周原始已转松)时贴上去会张冠李戴,不贴
  const flavor = last.p && last.p.state !== 0 && last.p.state === last.p.raw ? last.p.flavor : '';
  const history =
    st && !Number.isNaN(st.median)
      ? `历史同分(2018 起):BTC 13 周后中位 ${pctText(st.median)},跌超 10% 占 ${Math.round(st.pDown * 100)}%(${st.segs} 段)`
      : '历史同分:样本不足';

  return (
    <div className="shrink-0 px-3 pt-3 pb-1">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex gap-1">
          {SCORE_CELLS.map((c) => (
            <div key={c.score} className="flex flex-col items-center gap-0.5">
              <div
                className={cn(
                  'h-5 w-9 rounded-sm',
                  c.cls,
                  c.score === score ? 'ring-2 ring-neutral-300 ring-offset-1 ring-offset-neutral-950' : 'opacity-20',
                )}
              />
              <span className={cn('text-[10px]', c.score === score ? 'text-neutral-200' : 'text-neutral-600')}>
                {c.label}
              </span>
            </div>
          ))}
        </div>
        <span className="text-base font-medium text-neutral-100">
          流动性 {score > 0 ? '+' : ''}
          {score} {SCORE_CELLS[score + 3].label}
        </span>
        {last.reds >= LIQ.reds && (
          <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', STATE_LABEL[-1].cls)}>双红</span>
        )}
        <span className="text-sm text-neutral-300">
          {dims}
          {flavor && `(${flavor})`}
        </span>
      </div>
      <div className="mt-1 text-xs text-neutral-500">
        {history} · 已持续 {weeksInNet(rows)} 周 · 截至 {last.date}(周三)· 净分不加权、G 只计紧,三维不同向看下表
      </div>
    </div>
  );
}

export function LiquidityMarginal({ interval }: { interval: Interval }) {
  const { rows, stats } = useLiqData();

  return (
    <div className="flex h-full flex-col">
      <ScoreHeader rows={rows} stats={stats} />
      <StateTable rows={rows} />
      <div className="min-h-0 flex-1">
        <DocChart doc={LIQUIDITY_MARGINAL} interval={interval} />
      </div>
    </div>
  );
}
