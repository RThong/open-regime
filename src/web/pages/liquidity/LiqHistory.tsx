// 流动性历史色带:水温 / 分布 / 联储 / 水量四条 + BTC 对照(对数轴),一周一格,悬停看那一周。
import { type PointerEvent, useState } from 'react';
import { cn } from '../../lib/utils';
import { gEffect, liqChanges, type LiqWeek } from '../../../shared/indicators/liquidityState';
import { changeText, DIM_NAME, FED_FILL, FED_NAME, gText, pText, stateFill, WATER_FILL, waterText } from './labels';

export type HistoryWeek = LiqWeek & { btc?: number };

const RANGES = [
  { weeks: 26, label: '6 个月' },
  { weeks: 104, label: '2 年' },
  { weeks: Infinity, label: '全部' },
];
const W = 1180;
const H = 328;
const PAD = { l: 52, r: 64 };
const PLOT_B = 306;
const BTC_Y = { top: 190, bottom: 300 };
const BTC_TICKS = [5e3, 1e4, 2e4, 4e4, 6e4, 8e4, 1.2e5, 2e5];
const LANES = [
  { name: '水温', y: 4, h: 38, cls: (w: LiqWeek) => stateFill(w.p?.state) },
  { name: '分布', y: 48, h: 38, cls: (w: LiqWeek) => (w.rich ? HATCH : stateFill(gEffect(w))) },
  { name: '联储', y: 102, h: 18, cls: (w: LiqWeek) => w.fed && FED_FILL[w.fed] },
  { name: '水量', y: 124, h: 18, cls: (w: LiqWeek) => (w.rich === undefined ? undefined : WATER_FILL[`${w.rich}`]) },
];
const HATCH = 'hatch';
const LEGEND = [
  { label: '紧', cls: 'bg-red-500' },
  { label: '松', cls: 'bg-green-600' },
  { label: '平 / 未报紧', cls: 'bg-neutral-800' },
  { label: '缩表 / 水少', cls: 'bg-sky-500/25' },
  { label: '维持', cls: 'bg-sky-500/60' },
  { label: 'QE / 水多', cls: 'bg-sky-300' },
];

/** 相邻同类的周并成一段 */
function runs(weeks: LiqWeek[], cls: (w: LiqWeek) => string | undefined) {
  return weeks.reduce<{ from: number; to: number; cls?: string }[]>((out, w, i) => {
    const c = cls(w);
    const prev = out[out.length - 1];
    if (prev && prev.cls === c) prev.to = i + 1;
    else out.push({ from: i, to: i + 1, cls: c });
    return out;
  }, []);
}

/** 时间刻度:全部按年,两年按季,半年按月 */
function timeTicks(weeks: LiqWeek[]) {
  const [len, step] = weeks.length > 200 ? [4, 1] : [7, weeks.length > 40 ? 3 : 1];
  return weeks.flatMap((w, i) => {
    const key = w.date.slice(0, len);
    const fresh = i > 0 && weeks[i - 1].date.slice(0, len) !== key;
    return fresh && (len === 4 || (Number(key.slice(5)) - 1) % step === 0) ? [{ i, key }] : [];
  });
}

function WeekLine({ week, changes }: { week: HistoryWeek; changes: string }) {
  return (
    <div className="mb-1.5 text-sm text-neutral-300">
      <b className="text-neutral-100">{week.date}</b>
      {`　水温 ${pText(week.p?.state)} · 分布 ${gText(week)}　|　${week.fed ? FED_NAME[week.fed] : '联储无数据'} · ${waterText(week.rich)}`}
      {week.btc !== undefined && `　|　BTC ${Math.round(week.btc).toLocaleString('en-US')}`}
      {changes && <b className="text-neutral-100">{`　|　这周${changes}`}</b>}
    </div>
  );
}

export function LiqHistory({ weeks: all }: { weeks: HistoryWeek[] }) {
  const [range, setRange] = useState(104);
  const [hover, setHover] = useState<number>();

  const weeks = all.slice(-Math.min(range, all.length));
  const cell = (W - PAD.l - PAD.r) / weeks.length;
  const x = (i: number) => PAD.l + i * cell;
  const at = Math.min(hover ?? weeks.length - 1, weeks.length - 1);
  const changes = liqChanges(all)
    .filter((c) => c.date === weeks[at].date)
    .map((c) => `${DIM_NAME[c.dim]}${changeText(c)}`)
    .join('、');

  const logs = weeks.flatMap((w) => (w.btc ? [Math.log(w.btc)] : []));
  const [lo, hi] = [Math.min(...logs), Math.max(...logs)];
  const y = (v: number) => BTC_Y.bottom - ((Math.log(v) - lo) / (hi - lo || 1)) * (BTC_Y.bottom - BTC_Y.top);
  const gap = weeks.length > 200 ? 0 : 2;
  // 从低到高挑刻度,和上一个挨太近(文字会叠)就跳过
  const ticks = BTC_TICKS.filter((v) => Math.log(v) >= lo && Math.log(v) <= hi).reduce<number[]>(
    (out, v) => (out.length && y(out[out.length - 1]) - y(v) < 15 ? out : out.concat(v)),
    [],
  );

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - box.left) / box.width) * weeks.length);
    setHover(Math.max(0, Math.min(weeks.length - 1, i)));
  };

  return (
    <section className="rounded-lg border border-neutral-800 p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold text-neutral-100">
          历史<span className="ml-2 text-xs font-normal text-neutral-400">鼠标移上去看那一周</span>
        </h2>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r.label}
              type="button"
              aria-pressed={r.weeks === range}
              onClick={() => {
                setRange(r.weeks);
                setHover(undefined);
              }}
              className={cn(
                'cursor-pointer rounded px-2.5 py-1 text-xs',
                r.weeks === range ? 'bg-neutral-700 text-neutral-100' : 'text-neutral-400 hover:bg-neutral-800',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <WeekLine week={weeks[at]} changes={changes} />

      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="流动性状态历史与 BTC 对照">
        <defs>
          <pattern id="liq-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="2" height="6" className="fill-neutral-700" />
          </pattern>
        </defs>
        {timeTicks(weeks).map((t) => (
          <g key={t.key}>
            <line x1={x(t.i)} x2={x(t.i)} y1={0} y2={PLOT_B} className="stroke-neutral-800" />
            <text x={x(t.i) + 3} y={H - 6} fontSize={12} className="fill-neutral-500">
              {t.key}
            </text>
          </g>
        ))}
        {LANES.map((lane) => (
          <g key={lane.name}>
            <text x={0} y={lane.y + lane.h / 2 + 5} fontSize={13} className="fill-neutral-300">
              {lane.name}
            </text>
            {runs(weeks, lane.cls).map(
              (r) =>
                r.cls && (
                  <rect
                    key={r.from}
                    x={x(r.from)}
                    y={lane.y}
                    width={(r.to - r.from) * cell - (r.to < weeks.length ? gap : 0)}
                    height={lane.h}
                    {...(r.cls === HATCH ? { fill: 'url(#liq-hatch)' } : { className: r.cls })}
                  />
                ),
            )}
          </g>
        ))}
        {logs.length > 1 && (
          <g>
            <text x={0} y={240} fontSize={13} className="fill-neutral-300">
              BTC
            </text>
            <text x={0} y={256} fontSize={11} className="fill-neutral-500">
              对数轴
            </text>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="stroke-neutral-800" />
                <text x={W - PAD.r + 8} y={y(v) + 4} fontSize={12} className="fill-neutral-500">
                  {v / 1e3}k
                </text>
              </g>
            ))}
            <polyline
              fill="none"
              strokeWidth={2}
              className="stroke-neutral-300"
              points={weeks.flatMap((w, i) => (w.btc ? [`${x(i + 0.5)},${y(w.btc)}`] : [])).join(' ')}
            />
          </g>
        )}
        <line
          x1={x(at + 0.5)}
          x2={x(at + 0.5)}
          y1={0}
          y2={PLOT_B}
          strokeDasharray="3 3"
          className="stroke-neutral-400"
        />
        <rect
          x={PAD.l}
          y={0}
          width={W - PAD.l - PAD.r}
          height={PLOT_B}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(undefined)}
        />
      </svg>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-400">
        {LEGEND.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <i className={cn('h-3 w-3 rounded-sm', l.cls)} />
            {l.label}
          </span>
        ))}
        <span>斜线 = 水多,分布不计入</span>
        <span>空白 = 没有数据</span>
      </div>
    </section>
  );
}
