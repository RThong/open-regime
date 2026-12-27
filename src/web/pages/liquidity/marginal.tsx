// 「流动性 › 边际」tab:一句话结论 + 边际(水温 / 分布离报紧线多远)+ 背景(联储 / 水量)+ 历史色带对照 BTC。
// 规格见 docs/liquidity-marginal-panel-handoff.md §0;判定都在 shared/indicators/liquidityState,这里只取数和摆放。
import { type ReactNode, useMemo, useState } from 'react';
import { InfoTip } from '../../components/InfoTip';
import { cn } from '../../lib/utils';
import { requestKey, type SeriesRequest, useSeriesData } from '../../views/chartDoc/useSeriesData';
import { LIQ, type LiqState } from '../../../shared/indicators/liquidityMarginal';
import {
  BG,
  fedChange,
  gEffect,
  liqChanges,
  type LiqWeek,
  liquidityState,
  repoSpike,
  type Verdict,
  verdict,
  weeksSame,
} from '../../../shared/indicators/liquidityState';
import { changeText, DIM_NAME, FED_NAME, gStateText, gText, pText, waterText } from './labels';
import { LiqHistory } from './LiqHistory';

const LEGS = {
  fedLong: 'fedLongHoldings',
  fedTotal: 'fedSecurities',
  rrp: 'reverseRepo',
  repo: 'repoUsage',
  sofr: 'sofr',
  iorb: 'iorb',
  y1: 'ust1y',
  y10: 'dgs10',
  rmp: 'rmpPlanned',
  btc: 'btc',
} as const;
type Leg = keyof typeof LEGS;
type Point = { date: string; value: number };

const REQS: SeriesRequest[] = Object.values(LEGS).map((series) => ({ series, shift: 0, daily: true }));
const SINCE = '2018-01-01';
const DAY = 86_400_000;
// 周三的数最晚周四出齐,下一个周三之后一天再更新:正常最多落后 8 天。联储持仓周四发、节假日会推到下周一
const STALE_DAYS = { weekly: 9, fed: 14 };

function useLiqData() {
  const { points, isLoading, error } = useSeriesData(REQS, '1D');
  // 各源先后到:第一次全部有了结果(成功或失败)才显示,免得把「还在加载」说成「没有数据」。
  // 只升不降:接口失败后会自动重试,那时 isLoading 又变 true,不能把已出的页面打回加载中
  const [ready, setReady] = useState(false);
  if (!ready && !isLoading) setReady(true);

  const data = useMemo(() => {
    const leg = (k: Leg): Point[] =>
      (points[requestKey({ series: LEGS[k], shift: 0, daily: true })] ?? []).map((p) => ({
        date: p.time,
        value: p.value,
      }));
    const x = {
      fedLong: leg('fedLong'),
      fedTotal: leg('fedTotal'),
      rrp: leg('rrp'),
      repo: leg('repo'),
      sofr: leg('sofr'),
      iorb: leg('iorb'),
      y1: leg('y1'),
      y10: leg('y10'),
    };
    const btc = leg('btc');
    const fedDate = x.fedTotal.at(-1)?.date;
    const today = new Date().toISOString().slice(0, 10);
    const weeks = liquidityState(x)
      .filter((w) => w.date >= SINCE)
      .map((w) => ({ ...w, btc: btc.findLast((p) => p.date <= w.date)?.value }));

    return {
      weeks,
      today,
      fed: fedChange(x, fedDate ?? ''),
      fedDate,
      rrp: x.rrp.at(-1),
      rmp: leg('rmp').findLast((p) => p.date <= today)?.value,
      spike: repoSpike(x.repo, x.sofr, today),
    };
  }, [points]);

  return { ...data, ready, error };
}
type LiqData = ReturnType<typeof useLiqData>;

function signed(x: number, digits = 0) {
  const s = Math.abs(x).toFixed(digits);
  return `${x > 0 ? '+' : x < 0 ? '−' : ''}${s}`;
}

// 十亿美元 → 亿美元
function yi(x: number) {
  return `${Math.round(x * 10).toLocaleString('en-US')} 亿`;
}

function monthDay(d: string) {
  return d.slice(5).replace('-', '/');
}

function daysSince(d: string, today: string) {
  return Math.round((Date.parse(today) - Date.parse(d)) / DAY);
}

function span(weeks: number) {
  return weeks >= 52
    ? `约 ${Math.round(weeks / 52)} 年`
    : weeks >= 9
      ? `约 ${Math.round(weeks / 4.35)} 个月`
      : `${weeks} 周`;
}

const VERDICT: Record<Verdict, { text: string; cls: string }> = {
  unknown: { text: '判定不完整', cls: 'text-neutral-400' },
  split: { text: '分化', cls: 'text-amber-400' },
  veryTight: { text: '很紧', cls: 'text-red-400' },
  tight: { text: '偏紧', cls: 'text-red-400' },
  flat: { text: '平稳', cls: 'text-neutral-400' },
  loose: { text: '偏松', cls: 'text-green-400' },
};

const NOTE = [
  '状态描述,不是买卖信号:2018 起按「偏紧就空仓」持有 BTC,年化和一直拿着打平,2022-07 以后明显更差(bun run backtest liqState,close / nextClose 两档都是)。',
  '',
  '【边际】每周三判一次,新状态连续 2 周相同才生效。',
  `水温:1 年期美债 20 个交易日升 ≥ ${LIQ.pRate}bp = 紧、降 ≥ ${LIQ.pRate}bp = 松;或 1 年期没降、10Y−1Y 收窄 ≥ ${LIQ.pFlat}bp 也算紧。`,
  `分布:近 ${LIQ.gDays} 个交易日(月末、月初、15 号起头两天不算)动用回购 ≥ ${LIQ.gUseDays} 天,或 SOFR−IORB 比自身前 ${LIQ.gMedian} 日中位数高 > ${LIQ.gDev}bp = 紧。水多时不计入。`,
  '',
  `【背景】连续 ${BG.confirm} 周相同才切换。`,
  `联储(用上一个周三已发布的持仓):中长期国债 + MBS 13 周增 ≥ ${yi(BG.qe)} = QE;国债 + MBS 合计 13 周降 ≥ ${yi(-BG.qt)} = 缩表;其余 = 维持。只买短债(RMP)不算 QE。`,
  `水量:QE,或 RRP 够厚 = 水多;RRP 跌破 ${yi(BG.rrpThin)} 转水少,回到 ${yi(BG.rrpThick)} 以上才重新算水多。`,
  '',
  '⚠️ 财政部抽水(TGA)没有单独覆盖:「未报紧」不等于没有收紧。',
  '⚠️ BTC 周期策略用的「流动性净分」是另一套旧口径(水量按准备金),和这里会不一致。',
].join('\n');

function Headline({ weeks, today, error }: Pick<LiqData, 'weeks' | 'today' | 'error'>) {
  const last = weeks[weeks.length - 1];
  const v = VERDICT[verdict(last)];
  const all = liqChanges(weeks);
  const recent = all.filter((c) => c.date === all[all.length - 1].date);
  const ago = recent.length ? weeks.length - 1 - weeks.findIndex((w) => w.date === recent[0].date) : 0;
  const lag = daysSince(last.date, today);

  return (
    <header>
      <h1 className="flex items-center text-3xl font-semibold text-neutral-100">
        {waterText(last.rich)}，边际<span className={v.cls}>{v.text}</span>
        <InfoTip text={NOTE} className="ml-3" />
      </h1>
      {recent.length > 0 && (
        <p className="mt-2 text-base text-neutral-200">
          {recent.map((c) => `${DIM_NAME[c.dim]} ${monthDay(c.date)} ${changeText(c)}`).join('，')}，
          <b>
            {ago
              ? `到现在第 ${ago + 1} 周，${verdict(last) === 'unknown' ? '本周数据不全' : '本周没有新变化'}`
              : '就在本周'}
          </b>
        </p>
      )}
      <p className="mt-1 text-sm text-neutral-400">
        判定到 {last.date}(周三)
        {error && <b className="ml-2 text-amber-400">⚠ 有数据没取到,稍后刷新再看</b>}
        {lag > STALE_DAYS.weekly && (
          <b className="ml-2 text-amber-400">⚠ 已过 {lag} 天,数据可能没更新,以下是上次已知状态</b>
        )}
      </p>
    </header>
  );
}

type GaugeProps = {
  name: string;
  rule: string;
  /** 从松到紧的刻度范围;越负越紧的量把大的放前面 */
  range: [number, number];
  tight: number;
  loose?: number;
  now: number;
  was?: number;
  text: string;
  /** 前提不满足:过了线也不算 */
  off?: boolean;
};

/** 一条刻度:越靠右越紧,红区 = 过了报紧线 */
function Gauge({ name, rule, range: [lo, hi], tight, loose, now, was, text, off }: GaugeProps) {
  const pos = (v: number) => `${Math.max(2, Math.min(98, ((v - lo) / (hi - lo)) * 100))}%`;

  return (
    <div className="my-1.5 grid grid-cols-[11.5rem_1fr_4rem] items-center gap-3">
      <div className="text-sm text-neutral-200">
        {name}
        <div className="text-xs text-neutral-500">{rule}</div>
      </div>
      <div className="relative h-3.5 rounded-full bg-neutral-800">
        <div
          className={cn(
            'absolute inset-y-0 right-0 rounded-r-full border-l-2 border-red-500',
            off ? 'border-dashed bg-red-500/10' : 'bg-red-500/30',
          )}
          style={{ left: pos(tight) }}
        />
        {loose !== undefined && (
          <div
            className="absolute inset-y-0 left-0 rounded-l-full border-r-2 border-green-600 bg-green-600/25"
            style={{ width: pos(loose) }}
          />
        )}
        {was !== undefined && (
          <div
            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-neutral-400 bg-neutral-950"
            style={{ left: pos(was) }}
          />
        )}
        <div
          className="absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-neutral-950 bg-neutral-100"
          style={{ left: pos(now) }}
        />
      </div>
      <div className="text-right text-sm font-semibold tabular-nums text-neutral-100">{text}</div>
    </div>
  );
}

// 深色块上的字两套主题都要浅:neutral 会随主题翻,用不翻的 red / green-50;sky-300 会翻(浅色主题是深蓝),配 neutral-950
const TILE: Record<LiqState, string> = {
  [-1]: 'bg-red-600/90 text-red-50',
  0: 'bg-neutral-800 text-neutral-100',
  1: 'bg-green-700 text-green-50',
};

function Dim(p: { name: string; text: string; tone?: LiqState; weeks: number; why: string; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-4 border-t border-neutral-800 py-2 first-of-type:border-t-0">
      <div className={cn('rounded-lg py-2.5 text-center text-sm', TILE[p.tone ?? 0])}>
        {p.name}
        <div className={cn('font-bold', p.text.length > 1 ? 'py-1 text-lg' : 'text-2xl')}>{p.text}</div>
        <div className="text-xs">{p.weeks > 0 && `第 ${p.weeks} 周`}</div>
      </div>
      <div>
        <div className="font-medium text-neutral-100">{p.why}</div>
        {p.children}
      </div>
    </div>
  );
}

/** 本周读数和生效状态不同时提醒:连续两周才改判 */
function pending(x: { raw: LiqState; state: LiqState }, name: (s: LiqState) => string) {
  return x.raw === x.state ? '' : `;本周读数是「${name(x.raw)}」,连续两周才改判`;
}

function pWhy(p: NonNullable<LiqWeek['p']>) {
  const narrow = `10Y−1Y 收窄 ${-p.dsp}bp`;
  const reason =
    p.chg >= LIQ.pRate
      ? `1 年期利率 20 天升了 ${p.chg}bp,过线`
      : p.chg <= -LIQ.pRate
        ? `1 年期利率 20 天降了 ${-p.chg}bp,过线`
        : p.dsp > -LIQ.pFlat
          ? '两项都没过线'
          : p.chg >= 0
            ? `1 年期利率没降,${narrow},过线`
            : `${narrow},但 1 年期在降,不算紧`;
  return reason + pending(p, pText);
}

function gWhy(g: NonNullable<LiqWeek['g']>) {
  const hits = [g.dev > LIQ.gDev && '回购利率偏高', g.nUse >= LIQ.gUseDays && '频繁动用回购'].filter(Boolean);
  return (hits.length ? `${hits.join(',')},过线` : '两项都没过线') + pending(g, gStateText);
}

function MarginCard({ weeks, rmp, spike }: Pick<LiqData, 'weeks' | 'rmp' | 'spike'>) {
  const last: LiqWeek = weeks[weeks.length - 1];
  const was: LiqWeek | undefined = weeks[weeks.length - 5];
  const { p, g, rich } = last;
  const gOn = rich === undefined ? undefined : g;
  const gReason = rich ? '水多时不缺水,不计入' : rich === undefined ? '水量没有数据,不知道该不该看' : '没有数据';

  return (
    <section className="rounded-lg border border-neutral-800 p-4">
      <h2 className="font-semibold text-neutral-100">
        边际<span className="ml-2 text-xs font-normal text-neutral-400">最近往哪走,点越靠右越紧</span>
      </h2>
      <Dim
        name="水温"
        text={pText(p?.state)}
        tone={p?.state}
        weeks={weeksSame(weeks, (w) => w.p?.state)}
        why={p ? pWhy(p) : '没有数据'}
      >
        {p && (
          <>
            <Gauge
              name="1 年期利率,20 天变化"
              rule={`±${LIQ.pRate}bp 过线`}
              range={[-40, 40]}
              tight={LIQ.pRate}
              loose={-LIQ.pRate}
              now={p.chg}
              was={was?.p?.chg}
              text={`${signed(p.chg)}bp`}
            />
            <Gauge
              name="10Y−1Y 利差,20 天变化"
              rule={`收窄 ${LIQ.pFlat}bp 过线,1 年期没降才算`}
              range={[40, -40]}
              tight={-LIQ.pFlat}
              now={p.dsp}
              was={was?.p?.dsp}
              text={`${signed(p.dsp)}bp`}
              off={p.chg < 0}
            />
          </>
        )}
      </Dim>
      <Dim
        name="分布"
        text={gText(last)}
        tone={gEffect(last)}
        weeks={weeksSame(weeks, (w) => (w.rich === undefined || !w.g ? undefined : w.rich || w.g.state))}
        why={gOn && !rich ? gWhy(gOn) : gReason}
      >
        {gOn && (
          <>
            <Gauge
              name="回购利率比平时高多少"
              rule={`SOFR−IORB,高 ${LIQ.gDev}bp 过线`}
              range={[-10, 10]}
              tight={LIQ.gDev}
              now={gOn.dev}
              was={was?.g?.dev}
              text={`${signed(gOn.dev, 1)}bp`}
              off={rich}
            />
            <Gauge
              name="近 10 个交易日动用回购"
              rule={`月末等特殊日不算,${LIQ.gUseDays} 天过线`}
              range={[0, 8]}
              tight={LIQ.gUseDays}
              now={gOn.nUse}
              was={was?.g?.nUse}
              text={`${gOn.nUse} 天`}
              off={rich}
            />
          </>
        )}
      </Dim>
      <div className="flex flex-wrap justify-between gap-x-4 text-xs text-neutral-400">
        <span>
          {`补充:RMP ${rmp === undefined ? '无数据' : `本期计划买 ${yi(rmp)}短债`}`}
          {spike && ` · 特殊日回购峰值 ${yi(spike.value)}(${monthDay(spike.date)})`}
        </span>
        <span>● 现在 ○ 4 周前</span>
      </div>
    </section>
  );
}

function Steps<T>({ items, on }: { items: { key: T; label: string; cls: string }[]; on: T | undefined }) {
  return (
    <div className="my-1.5 flex gap-1">
      {items.map((s) => (
        <span
          key={s.label}
          className={cn(
            'flex-1 rounded py-1 text-center text-sm',
            s.key === on ? cn('font-bold', s.cls) : 'bg-neutral-800/60 text-neutral-500',
          )}
        >
          {s.label}
        </span>
      ))}
    </div>
  );
}

const FED_STEPS = [
  { key: 'qt' as const, label: FED_NAME.qt, cls: 'bg-sky-500/25 text-neutral-100' },
  { key: 'hold' as const, label: FED_NAME.hold, cls: 'bg-sky-500/60 text-neutral-100' },
  { key: 'qe' as const, label: FED_NAME.qe, cls: 'bg-sky-300 text-neutral-950' },
];
const WATER_STEPS = [
  { key: false, label: '水少', cls: 'bg-sky-500/25 text-neutral-100' },
  { key: true, label: '水多', cls: 'bg-sky-300 text-neutral-950' },
];

function BackgroundCard({
  weeks,
  fed,
  fedDate,
  rrp,
  today,
}: Pick<LiqData, 'weeks' | 'fed' | 'fedDate' | 'rrp' | 'today'>) {
  const last = weeks[weeks.length - 1];
  const fedStale = !!fedDate && daysSince(fedDate, today) > STALE_DAYS.fed;

  return (
    <section className="rounded-lg border border-neutral-800 p-4 text-xs leading-relaxed text-neutral-400">
      <h2 className="mb-3 text-base font-semibold text-neutral-100">
        背景<span className="ml-2 text-xs font-normal text-neutral-400">底子,几年一变</span>
      </h2>
      <div className="text-sm font-medium text-neutral-200">联储</div>
      <Steps items={FED_STEPS} on={last.fed} />
      {fed ? (
        <>
          <div>
            {last.fed ? `已${span(weeksSame(weeks, (w) => w.fed))}` : '最近一期没有数据,无法判定'},
            <span className={cn(fedStale && 'font-bold text-amber-400')}>
              数据到 {monthDay(fed.date)}
              {fedStale && ',可能没更新'}
            </span>
          </div>
          <div>{`13 周合计 ${signed(fed.dTotal * 10)} 亿(降 ${yi(-BG.qt)} = 缩表)`}</div>
          <div>{`其中长债 + MBS ${signed(fed.dLong * 10)} 亿(增 ${yi(BG.qe)} = QE)`}</div>
        </>
      ) : (
        <div className={cn(fedStale && 'font-bold text-amber-400')}>
          {fedDate
            ? `数据到 ${monthDay(fedDate)}${fedStale ? ',可能没更新' : ''};13 周前那期缺数,最新变化算不出`
            : '联储持仓没有数据,无法判定'}
        </div>
      )}
      <div className="mt-4 text-sm font-medium text-neutral-200">水量</div>
      <Steps items={WATER_STEPS} on={last.rich} />
      <div>
        {last.rich === undefined ? '数据不全,无法判定' : `已${span(weeksSame(weeks, (w) => w.rich))}`},按 QE 和 RRP 判断
      </div>
      <div>{rrp ? `RRP 缓冲 ${yi(rrp.value)}(${monthDay(rrp.date)}),低于 ${yi(BG.rrpThin)}算薄` : 'RRP 没有数据'}</div>
    </section>
  );
}

export function LiquidityMarginal() {
  const { ready, error, weeks, today, fed, fedDate, rrp, rmp, spike } = useLiqData();
  if (!ready || !weeks.length)
    return <div className="p-6 text-sm text-neutral-400">{ready ? '利率和回购数据都没取到,无法判定' : '加载中…'}</div>;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-3 px-4 py-2">
        <Headline weeks={weeks} today={today} error={error} />
        <div className="grid gap-4 lg:grid-cols-[5fr_2fr]">
          <MarginCard weeks={weeks} rmp={rmp} spike={spike} />
          <BackgroundCard weeks={weeks} fed={fed} fedDate={fedDate} rrp={rrp} today={today} />
        </div>
        <LiqHistory weeks={weeks} />
        <p className="pb-2 text-xs text-neutral-500">
          状态描述,不是买卖信号。只看联储持仓、利率和回购压力;财政部抽水(TGA)没有单独覆盖,「未报紧」不等于没有收紧。
        </p>
      </div>
    </div>
  );
}
