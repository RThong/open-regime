// 「产业监控」页头(看板块 kind: 'industryMonitor'):主线 · 阶段(自哪一季)· 综合分 · 四个维度卡。版式照「踩踏监控」。
// 读数全在 shared/calc/industryMonitor(服务端算历史用的同一套),这里只取数、上色。历史图是看板里下一块普通图。
import { InfoTip } from '../../components/InfoTip';
import { cn } from '../../lib/utils';
import {
  buildInputs,
  DIMS,
  type DimKey,
  ITEMS,
  type ItemReading,
  type Level,
  MAIN_THEME,
  MONITOR_SERIES,
  monitorSnapshot,
  type Point,
  type Stage,
} from '../../../shared/calc/industryMonitor';
import { calQuarter } from '../../../shared/calc/calQuarter';
import { requestKey, type SeriesRequest, useSeriesData } from '../chartDoc/useSeriesData';

// 只展示、不计分的两条(云收入同比)
const CLOUD = [
  { key: 'imCloudYoyAmzn', label: 'AWS' },
  { key: 'imCloudYoyGoogl', label: 'Google Cloud' },
] as const;

// 原始日线、不按页头周期聚合
const REQUESTS: SeriesRequest[] = [...MONITOR_SERIES, ...CLOUD.map((c) => c.key)].map((series) => ({
  series,
  shift: 0,
  daily: true,
}));

const TONE = {
  green: { text: 'text-green-400', dot: 'bg-green-500', box: 'border-green-500/50 bg-green-500/10' },
  yellow: { text: 'text-amber-400', dot: 'bg-amber-400', box: 'border-amber-400/50 bg-amber-400/10' },
  red: { text: 'text-red-400', dot: 'bg-red-500', box: 'border-red-500/50 bg-red-500/10' },
} as const;
const LEVEL_TONE: Record<Level, keyof typeof TONE> = { 0: 'green', 1: 'yellow', 2: 'red' };
const LEVEL_TEXT: Record<Level, string> = { 0: '正常', 1: '黄', 2: '红' };
const STAGE_TEXT: Record<Stage, string> = {
  green: '绿 · 新投入在回本',
  yellow: '黄 · 新投入没回本,老投入还在赚',
  red: '红 · 老投入也不赚了',
};
const CARD = 'rounded-lg border border-neutral-800 bg-neutral-900/40 p-4';

// 局限与来源(ⓘ 悬停看)
const NOTE = [
  'AI 这一轮只有一个周期,没法回测:权重和阈值是按判断定的,属于「观测」,不是「信号」。',
  '来源:整体 ROIC − WACC 的 8pp 出自中金 2026-11-09 研报(2015–2023 年均差);CDS 分界线、毛利率 3pp / 8pp、125 日均线和 −10% 满分是 AI 拟定、用户认可的初始值。',
  '缺数的项不计分,按能算的项的满分折算成 100 分制(CDS 历史短:ORCL 2025-08 起,其余几家 2026 年起,之前缺融资 CDS 15 分)。',
  '季频读数(ROIC / WACC / 融资比 / 上游财报)取最新一期,两次申报之间不变。阶段旁的「自某季」是数据所属季度(如 2025Q4 = 截至 2025-12-31 的那季);历史图的阶段色带按财报发布时间推后 45 天才生效,所以色带换色比这里写的季度晚。',
  'CDS 缺数时沿用 5 个工作日内的最近值(DTCC 成交稀、碰上假日常断 7~8 个日历日);四家巨头均值要四家都取得到才算。',
  '日频(CDS / 市场定价):卡片颜色要连续 3 天在新档才换;分数取最近 3 天原始值的中位数再给分(单日尖刺不算、变坏变好对称)—— 所以分数可能比颜色早一天动。',
  'GPU 租金不计分:对下半场是好事、对上游回报是坏事,方向矛盾(看「算力价格」tab)。',
].join('\n');

// 有正负的读数(ROIC 差、均线偏离、同比)带正号;毛利率两项是「比高点低多少」,恒 ≥ 0,不加
const UNSIGNED = new Set<string>(['nvdaGm', 'muGm']);

function fmt(v: number, unit: string, key: string) {
  const digits = unit === 'bp' ? 0 : 1;
  const sign = !UNSIGNED.has(key) && unit !== 'bp' && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}${unit === 'bp' ? ' bp' : unit === 'pp' ? 'pp' : '%'}`;
}

function Row({ r }: { r: ItemReading }) {
  const it = ITEMS.find((x) => x.key === r.key)!;
  const tone = r.state ? TONE[LEVEL_TONE[r.state.level]] : null;
  // 季频项标数据所属期末(各家财季期末不同,NVDA 是 10 月底,不换算成日历季度免得读成财年 Q4),日频标数据日
  const when = r.periodDate ? `期末 ${r.periodDate}` : r.state?.date;

  return (
    <div className="border-t border-neutral-800 py-2 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', tone ? tone.dot : 'bg-neutral-600')} />
          <span className="truncate text-xs font-semibold text-neutral-200">{it.label}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="w-20 rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 text-right text-xs font-bold tabular-nums text-neutral-100">
            {r.state ? fmt(r.state.value, it.unit, it.key) : '—'}
          </span>
          <span
            className={cn(
              'w-10 rounded border px-1 py-0.5 text-center text-[10px] font-semibold',
              tone ? [tone.box, tone.text] : 'border-neutral-700 text-neutral-500',
            )}
          >
            {r.state ? LEVEL_TEXT[r.state.level] : '无数据'}
          </span>
          <span className="w-14 text-right text-[11px] tabular-nums text-neutral-400">
            {r.state
              ? `${r.state.pts.toFixed(1)}/${it.max.toFixed(it.max % 1 ? 1 : 0)}`
              : `—/${it.max.toFixed(it.max % 1 ? 1 : 0)}`}
          </span>
        </div>
      </div>
      <div className="mt-0.5 pl-3.5 text-[11px] leading-snug text-neutral-500">
        {it.rule}
        {when && <span className="ml-1 text-neutral-600">· {when}</span>}
      </div>
    </div>
  );
}

function DimCard({ dim, readings, cloud }: { dim: DimKey; readings: ItemReading[]; cloud?: Point[][] }) {
  const mine = readings.filter((r) => ITEMS.find((it) => it.key === r.key)!.dim === dim);
  const known = mine.filter((r) => r.state);
  const got = known.reduce((s, r) => s + r.state!.pts, 0);
  const max = known.reduce((s, r) => s + ITEMS.find((it) => it.key === r.key)!.max, 0);

  return (
    <section className={CARD}>
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-xs font-bold text-neutral-100">
          {DIMS[dim].title} <span className="font-normal text-neutral-500">{DIMS[dim].max} 分</span>
        </h3>
        <span className="text-sm font-bold tabular-nums text-neutral-200">
          {known.length ? `${got.toFixed(1)} / ${max.toFixed(max % 1 ? 1 : 0)}` : '—'}
          {known.length < mine.length && (
            <span className="ml-1 text-[10px] font-normal text-neutral-500">缺 {mine.length - known.length} 项</span>
          )}
        </span>
      </div>
      {mine.map((r) => (
        <Row key={r.key} r={r} />
      ))}
      {cloud && (
        <div className="border-t border-neutral-800 pt-2 text-[11px] text-neutral-500">
          云收入单季同比(只显示、不计分;ORCL 只有 9 季不接):
          {CLOUD.map((c, i) => {
            const last = cloud[i].at(-1);
            return (
              <span key={c.key} className="ml-2 text-neutral-300">
                {c.label}{' '}
                {last ? `${last.value > 0 ? '+' : ''}${last.value.toFixed(1)}%(${calQuarter(last.date)})` : '—'}
              </span>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function IndustryMonitor() {
  const { points, isLoading, error } = useSeriesData(REQUESTS, '1D');
  if (isLoading) return <p className="text-sm text-neutral-500">产业监控加载中…</p>;
  // 部分源失败(如 AI CDS 曲线接口)不整块隐藏:拿到的照算,缺的项按缺数折算,顶上标一行

  const toPoints = (series: string): Point[] =>
    (points[requestKey({ series, shift: 0, daily: true })] ?? []).map((p) => ({
      date: String(p.time),
      value: p.value,
    }));
  const snap = monitorSnapshot(buildInputs(Object.fromEntries(MONITOR_SERIES.map((k) => [k, toPoints(k)]))));
  if (!snap)
    return <p className="text-sm text-amber-500">产业监控:暂无数据{error ? `(取数失败:${error.message})` : ''}</p>;

  const { stage, score } = snap;
  const missingPts = 100 - score.coverage;
  const missingLabels = score.missing.map((k) => ITEMS.find((it) => it.key === k)!.label);

  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-xs text-amber-500">部分数据取数失败,缺的项按缺数折算:{error.message}</p>}
      <div className={cn(CARD, 'flex flex-wrap items-center gap-x-6 gap-y-2')}>
        <span className="text-sm text-neutral-300">{MAIN_THEME}</span>
        {stage && (
          <span
            className={cn('rounded border px-2 py-1 text-sm font-bold', TONE[stage.stage].box, TONE[stage.stage].text)}
          >
            {STAGE_TEXT[stage.stage]} · 自 {stage.since}
          </span>
        )}
        <span className="flex items-baseline gap-1.5">
          <span className="text-xs text-neutral-500">综合分</span>
          <span className="text-2xl font-bold tabular-nums text-neutral-100">
            {Number.isFinite(score.total) ? score.total : '—'}
          </span>
          <span className="text-xs text-neutral-500">/ 100</span>
        </span>
        {missingPts > 0 && (
          <span className="text-xs text-neutral-500">
            缺 {missingPts} 分未计(按能算的项折算):{missingLabels.join('、')}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1 text-[11px] text-neutral-500">
          {snap.date} · 局限与来源
          <InfoTip text={NOTE} />
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(Object.keys(DIMS) as DimKey[]).map((d) => (
          <DimCard
            key={d}
            dim={d}
            readings={snap.readings}
            cloud={d === 'return' ? CLOUD.map((c) => toPoints(c.key)) : undefined}
          />
        ))}
      </div>
    </div>
  );
}
