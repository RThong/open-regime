// 命令行回测:取数 → src/server/backtest 跑全部变体 × 两档成交 + 时点校验 → 打印固定格式报告。
//   bun run backtest <策略 id> [--grid] [--strict] [--cash-yield]
//   --grid   加跑参数敏感性网格
//   --strict 时点校验逐日查(默认抽查换仓日前后 + 等距,逐日很慢)
//   --cash-yield 现金按 SOFR 计息(读 /api/regime,要先 bun run dev;默认按 0)
// 回测一律走这里(AGENTS.md「约定」),别另写临时脚本:口径(成交时点 / 成本 / 记账 / 时点校验)锁在引擎里。
// 取数:vixTerm 读本机库 + 现拉 Yahoo / CBOE;btcCycle / liqState 读本机 dev server 的 /api/regime(和看板同一份序列,要先 bun run dev)
import { parseArgs } from 'node:util';
import { HISTORY_START_DATE } from '../src/server/config';
import { runBacktest } from '../src/server/backtest/backtest';
import type { Raw } from '../src/server/backtest/lookahead';
import { formatReport } from '../src/server/backtest/report';
import { STRATEGIES } from '../src/server/backtest/strategies';
import { createYahooFetcher } from '../src/server/fetchers/yahoo';
import { volIndex } from '../src/server/live/market';
import { openDb } from '../src/server/storage/db';
import { getMarketSeries } from '../src/server/storage/repository';
import { closedOnly } from '../src/shared/indicators/btcCycle';

type Pt = { date: string; value: number };

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

// btcCycle 与 --cash-yield 都读 /api/regime,同一次运行只拉一遍
const fetched = new Map<string, Promise<unknown>>();
function getJson<T>(path: string): Promise<T> {
  const hit = fetched.get(path) ?? fetchJson(path);
  fetched.set(path, hit);
  return hit as Promise<T>;
}

async function fetchJson(path: string): Promise<unknown> {
  const api = `http://localhost:${process.env.API_PORT ?? 3000}`;
  const res = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(180_000) }).catch((e) =>
    fail(`连不上 ${api}${path}(${e}):btcCycle / liqState / --cash-yield 读本机看板的数据,先 bun run dev`),
  );
  if (!res.ok) fail(`${path} 返回 ${res.status}`);
  return await res.json();
}

function need(name: string, pts: Pt[] | undefined): Pt[] {
  if (!pts?.length) fail(`缺序列 ${name}`);
  return pts;
}

async function loadVixTerm(): Promise<Raw> {
  const db = openDb();
  const [vx1, vx3] = (() => {
    try {
      return [getMarketSeries(db, 'VX1'), getMarketSeries(db, 'VX3')];
    } finally {
      db.close();
    }
  })();
  const yahoo = createYahooFetcher();
  const since = new Date(HISTORY_START_DATE);
  const [vxn, qqq, tqqq] = await Promise.all([
    volIndex('VXN'),
    yahoo.fetchAdjDailyBars('QQQ', since),
    yahoo.fetchAdjDailyBars('TQQQ', since),
  ]);
  if (vxn.stale) console.error('⚠️ VXN 本次没拉到新数据,用的是上一份缓存');
  const adj = (bars: { date: string; adjClose: number }[]) => bars.map((b) => ({ date: b.date, value: b.adjClose }));

  return {
    VX1: need('VX1', vx1),
    VX3: need('VX3', vx3),
    VXN: need('VXN', vxn.value),
    QQQ: need('QQQ', adj(qqq)),
    TQQQ: need('TQQQ', adj(tqqq)),
  };
}

type Regime = {
  series: Record<string, Pt[]>;
  ohlc: Record<string, { time: string; close: number }[]>;
  partial?: boolean;
};

/** SOFR(2018-04 起);更早接联储目标区间中值(2008-12 起) */
async function loadCashRate(): Promise<{ rate: Pt[]; desc: string }> {
  const s = (await getJson<Regime>('/api/regime')).series;
  const sofr = need('sofr', s.sofr);
  const lower = new Map(need('fedTargetLower', s.fedTargetLower).map((p) => [p.date, p.value]));
  const mid = need('fedTargetUpper', s.fedTargetUpper).flatMap((p) => {
    const lo = lower.get(p.date);
    return p.date < sofr[0].date && lo !== undefined ? [{ date: p.date, value: (p.value + lo) / 2 }] : [];
  });

  return {
    rate: [...mid, ...sofr],
    desc: `SOFR(${sofr[0].date} 前接联储目标区间中值),前一天利率 ACT/360 计息`,
  };
}

/** btcCycle / liqState 共用:/api/regime + 美债全历史 */
async function loadBoard() {
  const [regime, ust] = await Promise.all([
    getJson<Regime>('/api/regime'),
    getJson<{ series: Record<string, Pt[]> }>('/api/yield-curve?source=treasury&history=full'),
  ]);
  if (regime.partial) console.error('⚠️ /api/regime 本次有源没拉全(partial),缺的用了上一份');
  const s = regime.series;
  const common = {
    BTC: need('BTC', closedOnly((regime.ohlc.btc ?? []).map((b) => ({ date: b.time, value: b.close })))),
    REPO: need('repoUsage', s.repoUsage),
    SOFR: need('sofr', s.sofr),
    IORB: need('iorb', s.iorb),
    Y1: need('ust 1Y', ust.series['1Y']),
    Y10: need('ust 10Y', ust.series['10Y']),
  };

  return { s, common };
}

async function loadBtcCycle(): Promise<Raw> {
  const { s, common } = await loadBoard();

  return {
    ...common,
    AVIV: need('btcAviv', s.btcAviv),
    DENSITY: need('btcSupplyDensity', s.btcSupplyDensity),
    SOPR: need('btcSthSopr', s.btcSthSopr),
    RESERVES: need('reserves', s.reserves),
  };
}

async function loadLiqState(): Promise<Raw> {
  const { s, common } = await loadBoard();

  return {
    ...common,
    FEDLONG: need('fedLongHoldings', s.fedLongHoldings),
    FEDTOTAL: need('fedSecurities', s.fedSecurities),
    RRP: need('reverseRepo', s.reverseRepo),
  };
}

const LOADERS: Record<string, () => Promise<Raw>> = {
  vixTerm: loadVixTerm,
  btcCycle: loadBtcCycle,
  liqState: loadLiqState,
};

function codeVersion(): string {
  const sha = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD']).stdout.toString().trim();
  const dirty = Bun.spawnSync(['git', 'status', '--porcelain', '--', 'src', 'scripts']).stdout.toString().trim();
  return `${sha || '?'}${dirty ? '(工作区有未提交改动)' : ''}`;
}

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    grid: { type: 'boolean', default: false },
    strict: { type: 'boolean', default: false },
    'cash-yield': { type: 'boolean', default: false },
  },
});
const id = positionals[0];
const strategy = id ? STRATEGIES[id] : undefined;
const load = id ? LOADERS[id] : undefined;
if (!strategy || !load)
  fail(`用法:bun run backtest <${Object.keys(STRATEGIES).join(' | ')}> [--grid] [--strict] [--cash-yield]`);

const fetchedAt = new Date().toISOString();
const [raw, cash] = await Promise.all([load(), values['cash-yield'] ? loadCashRate() : undefined]);
const result = runBacktest(strategy, raw, { grid: values.grid, strict: values.strict, cashRate: cash?.rate });
console.log(formatReport(strategy, result, { code: codeVersion(), fetchedAt, cash: cash?.desc }));
if (result.pit.some((p) => p.mismatches.length)) process.exit(1);
