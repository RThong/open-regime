// 「产业监控」v4 页头(看板块 kind: 'industryMonitor'):主线 · 资金阶段 + 颜色(自哪一季)· 综合分 / 覆盖率 / 主要贡献 · 五个维度卡。
// 整份快照由服务端每次请求算好(shared/calc/industryMonitor,routes/regime 的 monitorRead),这里只显示 —— 与历史图同一次计算。
import type { ReactNode } from 'react';
import { InfoTip } from '../../components/InfoTip';
import { cn } from '../../lib/utils';
import {
  type Color,
  DIMS,
  type DimKey,
  FUNDING_TEXT,
  ITEM_DIM,
  ITEM_MAX,
  type ItemKey,
  type Level,
  MAIN_THEME,
  margLevel,
  overallLevel,
  type Snapshot,
  type State,
} from '../../../shared/calc/industryMonitor';
import { calQuarter } from '../../../shared/calc/calQuarter';
import { useRegimeData } from '../regime/regimeChart.hooks';

const TONE = {
  green: { text: 'text-green-400', dot: 'bg-green-500', box: 'border-green-500/50 bg-green-500/10' },
  yellow: { text: 'text-amber-400', dot: 'bg-amber-400', box: 'border-amber-400/50 bg-amber-400/10' },
  orange: { text: 'text-orange-400', dot: 'bg-orange-500', box: 'border-orange-500/50 bg-orange-500/10' },
  red: { text: 'text-red-400', dot: 'bg-red-500', box: 'border-red-500/50 bg-red-500/10' },
  pending: { text: 'text-neutral-400', dot: 'bg-neutral-500', box: 'border-neutral-600 bg-neutral-800/40' },
} as const;
const LEVEL_TONE: Record<Level, 'green' | 'yellow' | 'red'> = { 0: 'green', 1: 'yellow', 2: 'red' };
const LEVEL_TEXT: Record<Level, string> = { 0: '正常', 1: '黄', 2: '红' };
const COLOR_TEXT: Record<Color, string> = {
  green: '绿 · capex ÷ OCF < 90%',
  yellow: '黄',
  orange: '橙 · 新投入回报未达资本成本 + 1pp 安全垫',
  red: '红 · 整体 ROIC 低于 WACC',
  pending: '待确认',
};
const CARD = 'rounded-lg border border-neutral-800 bg-neutral-900/40 p-4';

// 规则与局限(ⓘ 悬停看)
const NOTE = [
  '原则:capex 由自有经营现金流支付时,看「投得多不多、现金流够不够」;依赖外部资金后,「能不能挣回来」权重才变高 —— 回报风险得分 = 30 × d × r,d 是外部依赖系数。',
  'd 在下限 0.2 时回报原始满分 6 分(全项可用时约占综合分 7.9 分);自筹期 d 也可能高于下限。',
  '用户已接受:回报很好时,综合分不反映融资规模(只有阶段标签变化),再融资脆弱性看 CDS。',
  '颜色只是资金与回报的状态标签,整体风险看综合分。「净债务融资」= 筹资现金流 + 净股东回报,含融资租赁本金、员工行权等,不是纯债务,所以叫「融资压力期」。',
  '资金阶段:进入 = capex ÷ OCF ≥ 100%,或净债务融资 ÷ capex ≥ 10% 连续 2 季;退回自筹期 = capex ÷ OCF < 100% 且净债务融资 ÷ capex < 5% 连续 2 季。5% 缓冲带只防 10% 附近来回振荡;capex ÷ OCF 在 100% 上下反复时仍会进出。',
  '「自某季」是数据所属季度;季频读数从五家里最晚的首次定期申报日起生效(历史色带同此),取不到申报日的那家按期末 + 45 天。',
  '历史 = 用最新申报(含重述)的数值、按首次申报日排时间重建,不等于当时可见的历史,只作监控、不作回测;税率按 税 ÷ 税前 截到 0~1,税前 ≤ 0 记 0。',
  'CDS:只在有新实际报价时重算(最近 3 个、15 天内报价的中位数),最多沿用 5 个美债营业日(去掉 SIFMA 债市休市日),之后变灰;颜色按最近 3 个报价(跨度 ≤ 10 天)相对当前档位升降。四家均值按「任一家有新报价」计事件,各成分同样只认 5 个美债营业日内的报价,≥ 3 家才出值。',
  '市场定价:分数取最近 3 个交易日偏离度的中位数;颜色按最近 3 个交易日相对当前档位升降。',
  '五家合计会掩盖个别公司,「最弱成员」部分弥补。只有一个周期,没法回测;阈值与系数是 AI 拟定、用户认可的初始值,属观测不是信号。整体 ROIC − WACC 的 8pp 出自中金 2026-11-09 研报。',
].join('\n');

/**
 * 比例 → 百分数。OCF ≤ 0 时 capex ÷ OCF 与 e 在服务端是 Infinity,经 JSON 变成 null —— 传 ocf 进来按 ocf ≤ 0 显示「∞」,
 * 别显示成「—」(那是缺数,规格要求 OCF ≤ 0 视为 ≥ 100%、不是缺数)
 */
function pct(v: number | null | undefined, digits = 1, ocf?: number) {
  if (ocf !== undefined && ocf <= 0) return '∞(OCF ≤ 0)';
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}
/** 边际参与度提示:0% 写原因;部分参与写投入资本增速(如「边际参与度 40%(投入资本增速 1.8%)」);满参与不写 */
function wmNote(q: Snapshot['reading']['quarter']) {
  if (!q || q.wm >= 1) return undefined;
  const head = `边际参与度 ${Math.round(q.wm * 100)}%`;
  if (q.wm === 0) return `${head}(${q.wmReason ?? '源数据缺失'})`;
  return `${head}(投入资本增速 ${((q.icGrowth ?? 0) * 100).toFixed(1)}%)`;
}

function signed(v: number, unit: string, digits = 1) {
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}${unit}`;
}
function money(v: number | undefined) {
  if (v === undefined) return '—';
  return `${v > 0 ? '+' : ''}${(v / 1000).toFixed(1)} 十亿美元`;
}

type RowProps = {
  label: string;
  value: string;
  level?: Level;
  pts?: number;
  max?: number;
  rule?: string;
  when?: string;
  note?: string;
  /** 这一项没有颜色(回报风险得分):不显示档位色块 */
  noBadge?: boolean;
};

function Row({ label, value, level, pts, max, rule, when, note, noBadge }: RowProps) {
  const tone = level !== undefined ? TONE[LEVEL_TONE[level]] : null;
  const maxText = max === undefined ? '' : max.toFixed(max % 1 ? 1 : 0);
  return (
    <div className="border-t border-neutral-800 py-2 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', tone ? tone.dot : 'bg-neutral-600')} />
          <span className="truncate text-xs font-semibold text-neutral-200">{label}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="min-w-20 rounded border border-neutral-800 bg-neutral-900 px-2 py-0.5 text-right text-xs font-bold tabular-nums text-neutral-100">
            {value}
          </span>
          {!noBadge && (
            <span
              className={cn(
                'w-10 rounded border px-1 py-0.5 text-center text-[10px] font-semibold',
                tone ? [tone.box, tone.text] : 'border-neutral-700 text-neutral-500',
              )}
            >
              {level !== undefined ? LEVEL_TEXT[level] : '无数据'}
            </span>
          )}
          {max !== undefined && (
            <span className="w-14 text-right text-[11px] tabular-nums text-neutral-400">
              {pts !== undefined ? pts.toFixed(1) : '—'}/{maxText}
            </span>
          )}
        </div>
      </div>
      {(rule || when || note) && (
        <div className="mt-0.5 pl-3.5 text-[11px] leading-snug text-neutral-500">
          {note && <span className="mr-1 text-amber-500/90">{note}</span>}
          {rule}
          {when && <span className="ml-1 text-neutral-600">· {when}</span>}
        </div>
      )}
    </div>
  );
}

/** 只显示、不计分的一行 */
function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-neutral-800 py-1.5 text-[11px] text-neutral-500">
      <span>{label}</span>
      <span className="text-right tabular-nums text-neutral-300">{value}</span>
    </div>
  );
}

function DimCard({ dim, snap, children }: { dim: DimKey; snap: Snapshot; children: ReactNode }) {
  const d = snap.reading.score.byDim[dim];
  const keys = (Object.keys(ITEM_DIM) as ItemKey[]).filter((k) => ITEM_DIM[k] === dim);
  const missing = keys.filter((k) => !snap.reading.items[k]).length;
  return (
    <section className={CARD}>
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-xs font-bold text-neutral-100">
          {DIMS[dim].title} <span className="font-normal text-neutral-500">{DIMS[dim].max} 分</span>
        </h3>
        <span className="text-sm font-bold tabular-nums text-neutral-200">
          {d.max ? `${d.pts.toFixed(1)} / ${d.max.toFixed(d.max % 1 ? 1 : 0)}` : '—'}
          {missing > 0 && <span className="ml-1 text-[10px] font-normal text-neutral-500">缺 {missing} 项</span>}
        </span>
      </div>
      {children}
    </section>
  );
}

// 季频项标所属期 + 生效日;日频标数据日
function whenOf(s: State | undefined) {
  if (!s) return undefined;
  if (!s.availableAt) return s.date;
  return `${s.date.includes('Q') ? s.date : `期末 ${s.date}`} · ${s.availableAt} 生效`;
}

function ItemRow({
  k,
  snap,
  label,
  value,
  rule,
  note,
  noBadge,
}: {
  k: ItemKey;
  snap: Snapshot;
  label: string;
  value: (s: State) => string;
  rule: string;
  note?: string;
  noBadge?: boolean;
}) {
  const s = snap.reading.items[k];
  return (
    <Row
      noBadge={noBadge}
      label={label}
      value={s ? value(s) : '—'}
      level={noBadge ? undefined : s?.level}
      pts={s?.pts}
      max={ITEM_MAX[k]}
      rule={rule}
      when={whenOf(s)}
      note={note}
    />
  );
}

export function IndustryMonitor() {
  const { data, isLoading, error } = useRegimeData();
  const snap = data.industryMonitor;
  if (isLoading) return <p className="text-sm text-neutral-500">产业监控加载中…</p>;
  if (!snap) {
    return <p className="text-sm text-amber-500">产业监控:暂无数据{error ? `(取数失败:${error.message})` : ''}</p>;
  }

  const q = snap.reading.quarter;
  const color = q?.color ?? 'pending';
  const { score } = snap.reading;
  const cloud = (key: string, label: string) => {
    const last = data.series[key]?.at(-1);
    return `${label} ${last ? `${signed(last.value, '%')}(${calQuarter(last.date)})` : '—'}`;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className={cn(CARD, 'flex flex-wrap items-center gap-x-6 gap-y-2')}>
        <span className="text-sm text-neutral-300">{MAIN_THEME}</span>
        <span className={cn('rounded border px-2 py-1 text-sm font-bold', TONE[color].box, TONE[color].text)}>
          {q ? FUNDING_TEXT[q.funding] : '待确认'} ·{' '}
          {color === 'orange' && q?.wm === 0 ? `橙 · 边际不可判定(${q.wmReason ?? '源数据缺失'})` : COLOR_TEXT[color]}
          {snap.since && ` · 自 ${snap.since.q}`}
        </span>
        {snap.since && <span className="text-[11px] text-neutral-500">{snap.since.availableAt} 生效</span>}
        <span className="flex items-baseline gap-1.5">
          <span className="text-xs text-neutral-500">综合分</span>
          <span className="text-2xl font-bold tabular-nums text-neutral-100">
            {Number.isFinite(score.total) ? Math.round(score.total) : '—'}
          </span>
          <span className="text-xs text-neutral-500">/ 100</span>
        </span>
        <span className="text-xs text-neutral-500">
          覆盖 {Math.round(score.coverage)}/100
          {score.top.length > 0 && ` · 主要贡献:${score.top.map((d) => DIMS[d].title).join('、')}`}
        </span>
        <span className="ml-auto flex items-center gap-1 text-[11px] text-neutral-500">
          {snap.date} · 规则与局限
          <InfoTip text={NOTE} />
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <DimCard dim="funding" snap={snap}>
          <ItemRow
            k="capexOcf"
            snap={snap}
            label="capex ÷ OCF(TTM,五家合计)"
            value={(s) => pct(s.value, 1, q?.ocf)}
            rule="正常 < 60% · 黄 60~90% · 红 ≥ 90%;40% 0 分、100% 满分(OCF ≤ 0 满分)"
          />
          <ItemRow
            k="fcfYoy"
            snap={snap}
            label="TTM FCF 同比(与去年同一日历季度比)"
            value={(s) => (q?.fcfYoy !== undefined ? signed(s.value, '%') : money(q?.fcf))}
            rule="正常 ≥ −10% · 黄 −30~−10% · 红 < −30% 或 FCF ≤ 0;0 给 0 分、−50% 满分"
            note={q?.fcfNote}
          />
          <Info label="capex 同比" value={q?.capexYoy !== undefined ? signed(q.capexYoy * 100, '%') : '—'} />
          <Info label="净债务融资 ÷ capex" value={pct(q?.debtRatio)} />
          <Info label="外部依赖 e = max(净债务融资, capex − OCF, 0) ÷ OCF" value={pct(q?.e, 1, q?.ocf)} />
          {snap.weakest && (
            <Info
              label={`最弱成员 ${snap.weakest.ticker}(capex ÷ OCF 最高)`}
              value={`capex ÷ OCF ${pct(snap.weakest.capexOcf, 0, snap.weakest.ocf)} · TTM FCF ${money(snap.weakest.fcf)} · 净债务融资 ${money(snap.weakest.debtFin)}`}
            />
          )}
        </DimCard>

        <DimCard dim="return" snap={snap}>
          <Row
            label="边际 ROIC − WACC"
            value={q?.margSpread !== undefined ? signed(q.margSpread, 'pp') : '—'}
            level={q?.margSpread !== undefined ? margLevel(q.margSpread) : undefined}
            rule="正常 ≥ +1pp · 黄 −1~+1 · 红 < −1;+5pp 风险 0、−5pp 风险 1"
            note={wmNote(q)}
          />
          <Row
            label="整体 ROIC − WACC"
            value={q?.overallSpread !== undefined ? signed(q.overallSpread, 'pp') : '—'}
            level={q?.overallSpread !== undefined ? overallLevel(q.overallSpread) : undefined}
            rule="正常 ≥ 8pp(中金 2015–2023 均差)· 黄 0~8 · 红 < 0;+8pp 风险 0、0pp 风险 1"
          />
          <ItemRow
            k="return"
            snap={snap}
            noBadge
            label="回报风险得分 = 30 × d × r"
            value={(s) => `d ${q?.d?.toFixed(2) ?? '—'} · r ${s.value.toFixed(2)}`}
            rule="d = 0.2 + 0.8 × min(本季, 上季的 e) ÷ 30%;r = 边际与整体风险按 25 : 20 加权(边际按参与度打折)"
          />
          <div className="border-t border-neutral-800 pt-2 text-[11px] text-neutral-500">
            云收入单季同比(只显示、不计分):
            <span className="ml-2 text-neutral-300">{cloud('imCloudYoyAmzn', 'AWS')}</span>
            <span className="ml-2 text-neutral-300">{cloud('imCloudYoyGoogl', 'Google Cloud')}</span>
          </div>
        </DimCard>

        <DimCard dim="cds" snap={snap}>
          <ItemRow
            k="orclCds"
            snap={snap}
            label="ORCL 5Y CDS(平滑值)"
            value={(s) => `${s.value.toFixed(0)} bp`}
            rule="正常 < 150 · 黄 150~300 · 红 > 300;100bp 0 分、400bp 满分"
          />
          <ItemRow
            k="bigCds"
            snap={snap}
            label="四家巨头 CDS 均值(MSFT/GOOGL/AMZN/META)"
            value={(s) => `${s.value.toFixed(0)} bp`}
            rule="正常 < 60 · 黄 60~100 · 红 > 100;40bp 0 分、150bp 满分"
          />
        </DimCard>

        <DimCard dim="upstream" snap={snap}>
          {(
            [
              ['nvdaGm', 'NVDA 单季毛利率(比近 4 季高点低)'],
              ['muGm', 'MU 单季毛利率(比近 4 季高点低)'],
            ] as const
          ).map(([k, label]) => (
            <ItemRow
              key={k}
              k={k}
              snap={snap}
              label={label}
              value={(s) => `${s.value.toFixed(1)}pp`}
              rule="正常低 < 3pp · 黄 ≥ 3pp · 红 = 连续 2 季都低 ≥ 8pp;0pp 0 分、10pp 满分。一次性计提(如 H20)会亮黄并计满该季分值,亮不了红"
            />
          ))}
          {(
            [
              ['nvdaRev', 'NVDA 单季营收同比'],
              ['muRev', 'MU 单季营收同比'],
            ] as const
          ).map(([k, label]) => (
            <ItemRow
              key={k}
              k={k}
              snap={snap}
              label={label}
              value={(s) => signed(s.value, '%')}
              rule="黄 = 同比连续 2 季回落 · 红 = 同比 < 0;正常 0 分、黄一半、红满分"
            />
          ))}
        </DimCard>

        <DimCard dim="market" snap={snap}>
          {(
            [
              ['copper', 'LME 铜'],
              ['silverGold', '银 ÷ 金(SLV / GLD)'],
              ['smh', 'SMH 半导体'],
            ] as const
          ).map(([k, label]) => (
            <ItemRow
              key={k}
              k={k}
              snap={snap}
              label={`${label}(偏离 125 日均线)`}
              value={(s) => signed(s.value, '%')}
              rule="均线上方正常 · 跌破黄 · 跌破且均线低于 20 个交易日前红(相对当前档位、连续 3 个交易日才升降);3 日中位数 0 给 0 分、−10% 满分"
            />
          ))}
        </DimCard>
      </div>
    </div>
  );
}
