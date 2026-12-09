// 「BTC › 周期」tab:页头 当前仓位 + 最近一笔;「下一步等什么」表(加仓 / 离场条件逐条打勾);历次交易;
// 图上 BTC 价格叠仓位背景。判定都在 shared/indicators/btcCycle,这里只取数和摆放。
import { useMemo } from 'react';
import type { Interval } from '../../hooks/interval';
import { cn } from '../../lib/utils';
import type { ChartDoc } from '../../views/chartDoc/chartDoc';
import { DocChart } from '../../views/chartDoc/DocChart';
import { requestKey, type SeriesRequest, useSeriesData } from '../../views/chartDoc/useSeriesData';
import {
  btcCycle,
  CYCLE,
  closedOnly,
  type CycleRow,
  STALE_DAYS,
  type Tranche,
} from '../../../shared/indicators/btcCycle';
import { liquidityMarginal } from '../../../shared/indicators/liquidityMarginal';

const BTC = 'btc';
/** 满仓 = 总资产的 1/5(用户 2026-12-08 定),页头按它换算各档占总资产多少 */
const BUDGET = 0.2;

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
        '背景 = 仓位(研究候选):无底色 = 空仓,黄 = 1/3,蓝 = 2/3,紫 = 满仓。底色只在日线画。',
        `底部细带 = 风险提示(只看、不进仓位):估值高(AVIV > ${CYCLE.riskAviv})且 ${CYCLE.riskSoprHold} 天内出现过短期持有者 SOPR 顶部背离才亮` +
          `(价格在 365 日高点 ${Math.round((1 - CYCLE.riskSoprNear) * 100)}% 内,近 30 天 SOPR 尖峰高出 1 的部分 ≤ 前一年尖峰高出部分的一半,前峰 ≥ ${CYCLE.riskSoprPeak}),` +
          `且已经转弱:动能回落(AVIV 低于 ${CYCLE.riskMomDays} 天前)或破位(连续 ${CYCLE.maDays} 天收在 ${CYCLE.riskMa} 日线下)。` +
          `亮起后至少保持 ${CYCLE.riskShowHold} 天,横盘时不碎成一截一截。`,
        '2013 起条件成立 196 天(图上连成 16 段;不要求转弱 541 天,只看估值高 1108 天),条件成立的日子 53% 之后一年最多再涨 20% 且跌过 35%(不要求转弱 39%,任意一天 20%);' +
          '多数顶在过顶前后一周内亮(2013-11 +7、2021-04 当天、2021-11 +5、2024-12 −7);漏 2019-06,2025-10 冲顶时 AVIV 还在涨、顶当天不亮(06、08 月先亮过),2017-11 比顶早 35 天亮。' +
          '回测拿它离场:2018 起变好但主要靠 2021 两次、2022 起没提升,所以只看、不进仓位。',
        '',
        `抄底:① AVIV 连续 ${CYCLE.avivDays} 天 < ${CYCLE.aviv} → 1/3;② 已有 ①、在便宜区(AVIV 最后一次 < ${CYCLE.aviv} 后 ${CYCLE.zoneTail} 天内)、` +
          `供应密度 ≥ ${CYCLE.density}% 且流动性净分比 ${CYCLE.turnWeeks} 周前高 → 2/3;` +
          `③ 连续 ${CYCLE.maDays} 天收在 ${CYCLE.maIn} 和 ${CYCLE.maOut} 日线上 + 周 MACD 多 + 净分 ≥ 0 且不低于 ${CYCLE.weakWeeks} 周前 → 满仓。`,
        `离场:满仓的趋势仓 = 净分 ≤ ${CYCLE.liqRed} 或连续 ${CYCLE.maDays} 天收在 ${CYCLE.maOut} 日线下;抄底仓 = 净分 ≤ ${CYCLE.liqRed}。` +
          `净分 ≤ ${CYCLE.liqRed} 时不抄底;清仓后 ${CYCLE.cooldown} 天内不再买。`,
        '',
        '⚠️ 研究候选,不是交易建议。回测(bun run backtest btcCycle;BTC 子账户,2012 起连续运行、固定币数、单边 0.1%)2018 起:收盘成交净值 ×18.6、最大回撤 −42%;次日收盘成交 ×16.8 / −49%;买入持有 ×3.4 / −82%;每年 2 ~ 6 笔。',
        `⚠️ 抄底很少触发:AVIV < ${CYCLE.aviv} 只在 2015、2018-19、2022-23 三轮熊市最深处出现;2020-03 那种 V 型急跌抓不到,等 ③。② 历史上只走过两次。`,
        '⚠️ 卖得晚:2017 顶在 −57% 处才走(抛物线冲顶什么线都救不了),2021 两个顶在 −22% / −27%。',
        '⚠️ 全部参数(0.6、7 天、100 日线、−2、28 天)是看着这段历史定的,不算样本外;链上 / 供应密度用的是今天的历史快照,源头会重算。',
        '⚠️ 参数很敏感,别调:2018 起收盘成交,离场用 90 / 95 / 100 日线 ×9.0 / ×21.6 / ×18.6;确认天数 3 → 5 天 ×18.6 → ×8.8、回撤 −42% → −63%' +
          '(bun run backtest btcCycle --grid,2026-12-09 Codex 复核)。不是平滑高原,别据此改用当前最好的那个值。',
        '',
        '下单:UTC 日线收盘 = 日本 9:00,之后看信号;IBIT 用限价 GTC EXTO 单在盘后 / 夜盘(美东 20:00 前后)成交,大多能贴近「收盘成交」那档。' +
          '例外:夏令时的周五信号要等周日 20:00 开盘(晚 2 天),周六信号晚约 1 天。夜盘价差大,别挂市价单。',
        `链上 AVIV / 供应密度停更超过 ${STALE_DAYS} 天就当缺数据(不判 ① ②、不累计便宜天数),源头恢复后自动接上。`,
        '',
        '期权 / 空头辅助(研究候选,不进仓位和回测;用 IBIT,小规模,收益主体仍是现货):',
        `· 接近 AVIV ${CYCLE.aviv}:卖 30 ~ 60 天 put、行权价取 AVIV ${CYCLE.aviv} 对应价,被行权 = ① 买进;名义算在 ① 那 1/3 里、备足接货现金,不另加仓。`,
        '· 满仓且细带亮:卖 30 天备兑 call、行权价约现价 × 1.1,最多覆盖持股 25%;现货离场时同步买回。',
        '· 清仓前 120 天内风险细带亮过的空仓期:借券空 IBIT 净值 5% ~ 10%,比开空价涨 25% 或这段亏到净值 2% 就平,规则再买入时平;别用反向 ETF(每天重置,震荡损耗大)。',
        `· 供应密度 ≥ ${CYCLE.density}%:30 天平值跨式先纸面记录,真做每组 ≤ 净值 0.25%、一年 ≤ 2%。`,
        '· 不做:空仓期滚动买 put、一年期深虚 put、顶部卖 put。',
        '依据只是 BTC 日线 + DVOL 的模型粗估(无偏斜、无真实报价,2026-12-09 Codex 复核),方向为正但事件少、不当收益预期;每笔记真实成交和资金占用,做满 10 ~ 20 笔仍不比只做现货好就停掉那一层。',
      ].join('\n'),
    },
  ],
};

const LEGS = {
  aviv: 'btcAviv',
  density: 'btcSupplyDensity',
  sopr: 'btcSthSopr',
  reserves: 'reserves',
  repo: 'repoUsage',
  sofr: 'sofr',
  iorb: 'iorb',
  y1: 'ust1y',
  y10: 'dgs10',
};
// weekends:BTC 7×24,周线按周日收盘切、均线按日历日,去了周末就全错(工作日序列带上也无妨)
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
      btc: closedOnly(leg(BTC)),
      aviv: leg(LEGS.aviv),
      density: leg(LEGS.density),
      sopr: leg(LEGS.sopr),
      liq,
    });
  }, [points]);
}

const POS_LABEL: Record<Tranche, { text: string; cls: string }> = {
  0: { text: '空仓', cls: 'bg-neutral-500/20 text-neutral-300' },
  1: { text: '1/3', cls: 'bg-amber-500/20 text-amber-300' },
  2: { text: '2/3', cls: 'bg-sky-400/20 text-sky-300' },
  3: { text: '满仓', cls: 'bg-violet-400/25 text-violet-300' },
};

function Pill({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={cn('rounded px-1.5 py-0.5 text-sm font-medium', cls)}>{children}</span>;
}

function k(x: number) {
  return `${(x / 1000).toFixed(1)}k`;
}

function pct(x: number) {
  return `${x > 0 ? '+' : ''}${(x * 100).toFixed(0)}%`;
}

function Header({ rows }: { rows: CycleRow[] }) {
  const last = rows.at(-1);
  const lastTrade = rows.findLast((r) => r.trade);
  if (!last) return null;
  const pos = POS_LABEL[last.tranche];
  const share = (last.tranche / 3) * BUDGET;

  return (
    <div className="shrink-0 px-3 pt-3 pb-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-xs text-neutral-500">仓位</span>
        <Pill cls={pos.cls}>{pos.text}</Pill>
        <span className="text-sm text-neutral-300">占总资产 {(share * 100).toFixed(1)}%</span>
        {last.kind && <span className="text-xs text-neutral-400">{last.kind === 'trend' ? '趋势仓' : '抄底仓'}</span>}
        <span className="rounded border border-neutral-700 px-1 text-[10px] text-neutral-400">研究候选</span>
        {lastTrade?.trade && (
          <span className="text-sm text-neutral-300">
            最近一笔 {lastTrade.date} 在 {k(lastTrade.close)}:{POS_LABEL[lastTrade.trade.from].text} →{' '}
            {POS_LABEL[lastTrade.trade.to].text}({lastTrade.trade.why})
          </span>
        )}
      </div>
      <div className="mt-1 text-xs text-neutral-500">
        截至 {last.date} 收盘(只用已收盘的 UTC 日线;满仓 = 总资产 {BUDGET * 100}%,按当天收盘价成交)
      </div>
    </div>
  );
}

type Check = { name: string; ok: boolean; detail: string };

/** 当前状态下「下一步等什么」:加仓条件、离场条件、限制,逐条打勾 */
function checks(r: CycleRow): { group: string; items: Check[] }[] {
  const net = r.liq?.net;
  const n4 = r.liq?.net4;
  const n8 = r.liq?.net8;
  const red = net !== undefined && net <= CYCLE.liqRed;
  const has = (x: number | undefined): x is number => x !== undefined;
  const liqDetail = r.liq ? `净分 ${net}(4 周前 ${n4 ?? '—'},8 周前 ${n8 ?? '—'};截至周三 ${r.liq.date})` : '数据不足';

  const stepOne: Check = {
    name: `① AVIV 连续 ${CYCLE.avivDays} 天 < ${CYCLE.aviv}`,
    ok: r.cheapDays >= CYCLE.avivDays,
    detail: `AVIV ${r.aviv?.toFixed(3) ?? '—'}(前一天),已连续 ${r.cheapDays} / ${CYCLE.avivDays} 天`,
  };
  const stepTwo: Check[] = [
    { name: '② 在便宜区内', ok: !!r.zoneUntil, detail: r.zoneUntil ? `有效到 ${r.zoneUntil}` : '不在' },
    {
      name: `② 供应密度 ≥ ${CYCLE.density}%`,
      ok: has(r.density) && r.density >= CYCLE.density,
      detail: `${r.density?.toFixed(1) ?? '—'}%(7 日均线,前一天)`,
    },
    {
      name: `② 流动性净分 > ${CYCLE.turnWeeks} 周前`,
      ok: has(net) && has(n4) && net > n4,
      detail: liqDetail,
    },
  ];
  const stepThree: Check[] = [
    {
      name: `③ 连续 ${CYCLE.maDays} 天收在 ${CYCLE.maIn} / ${CYCLE.maOut} 日线上`,
      ok: r.aboveDays >= CYCLE.maDays,
      detail:
        has(r.ma200) && has(r.ma100)
          ? `收盘 ${k(r.close)} vs ${CYCLE.maIn} 日 ${k(r.ma200)}(${pct(r.close / r.ma200 - 1)})/ ${CYCLE.maOut} 日 ${k(r.ma100)}(${pct(r.close / r.ma100 - 1)}),已连续 ${r.aboveDays} 天`
          : '数据不足',
    },
    {
      name: '③ 周 MACD 多',
      ok: !!r.week && r.week.dif > r.week.dea,
      detail: r.week
        ? `DIF ${Math.round(r.week.dif)} vs DEA ${Math.round(r.week.dea)}(周日 ${r.week.date})`
        : '数据不足',
    },
    {
      name: `③ 流动性净分 ≥ 0 且 ≥ ${CYCLE.weakWeeks} 周前`,
      ok: has(net) && has(n8) && net >= 0 && net >= n8,
      detail: liqDetail,
    },
  ];
  const liqExit: Check = { name: `流动性净分 ≤ ${CYCLE.liqRed}`, ok: red, detail: liqDetail };
  const maExit: Check = {
    name: `连续 ${CYCLE.maDays} 天收在 ${CYCLE.maOut} 日线下`,
    ok: r.belowDays >= CYCLE.maDays,
    detail: has(r.ma100)
      ? `收盘 ${k(r.close)} vs ${k(r.ma100)}(${pct(r.close / r.ma100 - 1)}),已连续 ${r.belowDays} 天`
      : '数据不足',
  };
  const limits: Check[] = [
    { name: `流动性红(净分 ≤ ${CYCLE.liqRed})时不抄底`, ok: red, detail: liqDetail },
    {
      name: `清仓后 ${CYCLE.cooldown} 天冷却`,
      ok: r.cooldownLeft > 0,
      detail: r.cooldownLeft ? `还剩 ${r.cooldownLeft} 天` : '不在冷却',
    },
  ];

  // 各档要看的:空仓等 ① 或 ③;1/3 等 ② 或 ③;2/3 等 ③;抄底仓防流动性红;满仓看两条离场
  const byTranche: Record<Tranche, { group: string; items: Check[] }[]> = {
    0: [
      { group: '抄底(全部满足 → 1/3)', items: [stepOne] },
      { group: '趋势(全部满足 → 满仓)', items: stepThree },
      { group: '限制(亮 = 挡住买入)', items: limits },
    ],
    1: [
      { group: '加仓(全部满足 → 2/3)', items: stepTwo },
      { group: '趋势(全部满足 → 满仓)', items: stepThree },
      { group: '离场(亮 = 清仓)', items: [liqExit] },
    ],
    2: [
      { group: '趋势(全部满足 → 满仓)', items: stepThree },
      { group: '离场(亮 = 清仓)', items: [liqExit] },
    ],
    3: [{ group: '离场(任一亮 = 清仓)', items: [liqExit, maExit] }],
  };

  return byTranche[r.tranche];
}

function NextTable({ rows }: { rows: CycleRow[] }) {
  const last = rows.at(-1);
  if (!last) return null;

  return (
    <div className="shrink-0 px-3 pt-2 pb-1 text-xs">
      <div className="mb-1 text-neutral-400">下一步等什么</div>
      <table className="w-full">
        <tbody>
          {checks(last).flatMap(({ group, items }) =>
            items.map((c, i) => (
              <tr key={`${group}${c.name}`} className="border-t border-neutral-800">
                <td className="w-44 py-1 text-neutral-500">{i === 0 ? group : ''}</td>
                <td className="w-64 text-neutral-300">
                  <span className={c.ok ? 'text-green-400' : 'text-neutral-600'}>{c.ok ? '●' : '○'}</span> {c.name}
                </td>
                <td className="text-neutral-400">{c.detail}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

function Trades({ rows }: { rows: CycleRow[] }) {
  const trades = rows.filter((r) => r.trade && r.date >= '2016-01-01').reverse();

  return (
    <details className="shrink-0 px-3 pt-1 pb-1 text-xs">
      <summary className="cursor-pointer text-neutral-400">历次交易(2016 起 {trades.length} 笔,新的在上)</summary>
      <div className="max-h-48 overflow-y-auto">
        <table className="w-full">
          <tbody>
            {trades.map((r) => (
              <tr key={r.date} className="border-t border-neutral-800 text-neutral-300">
                <td className="w-24 py-0.5">{r.date}</td>
                <td className="w-20 text-right tabular-nums">{k(r.close)}</td>
                <td className="w-28 pl-3">
                  {POS_LABEL[r.trade!.from].text} → {POS_LABEL[r.trade!.to].text}
                </td>
                <td className="text-neutral-400">{r.trade!.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function BtcCycle({ interval }: { interval: Interval }) {
  const rows = useCycleRows();

  return (
    <div className="flex h-full flex-col">
      <Header rows={rows} />
      <NextTable rows={rows} />
      <Trades rows={rows} />
      <div className="min-h-0 flex-1">
        <DocChart doc={BTC_CYCLE_DOC} interval={interval} />
      </div>
    </div>
  );
}
