// 看板:竖 tab(视角)/ 横 tab / 图,定义在本机文件 data/dashboard.json(手改 / AI 改,页面只读,读取见 dashboardFile)。
// 与 pages/<视角>/ 里代码定义的内置 tab 完全分开(只是长得一样);以后内置 tab 也要迁到这里。
import { type ChartDoc, parseChartDoc } from '../../views/chartDoc/chartDoc';

/**
 * tab 里的一块内容:图(ChartDoc),或代码写好的固定卡片(只引用、不带配置)。
 * industryMonitor = 产业监控页头(阶段 + 综合分 + 维度卡,见 views/industryMonitor);它的历史图仍是普通 chart 块
 */
export type Block = { id: string; kind: 'chart'; doc: ChartDoc } | { id: string; kind: 'industryMonitor' };
export type DashboardTab = { id: string; label: string; blocks: Block[] };
export type DashboardPersp = { id: string; label: string; tabs: DashboardTab[] };
export type Dashboard = { v: 1; perspectives: DashboardPersp[] };

export const EMPTY_DASHBOARD: Dashboard = { v: 1, perspectives: [] };

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function hasIdLabel(x: unknown): x is { id: string; label: string } & Record<string, unknown> {
  return isObj(x) && typeof x.id === 'string' && typeof x.label === 'string';
}

function parseBlock(x: unknown): Block | null {
  if (!isObj(x) || typeof x.id !== 'string') return null;
  if (x.kind === 'industryMonitor') return { id: x.id, kind: 'industryMonitor' };
  if (x.kind !== 'chart') return null;

  const doc = parseChartDoc(x.doc);

  // 空图(一格都没有)不显示,算格式不对
  return doc && doc.panes.length > 0 ? { id: x.id, kind: 'chart', doc } : null;
}

/** 同一层里 id 重复的只留第一个(文件是手写的;重复的 id 会让两项一起显示),丢掉的照样计入 droppedCount */
function uniqueById<T extends { id: string }>(items: (T | null)[]): T[] {
  return items.filter((x) => x !== null).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
}

function parseTab(x: unknown): DashboardTab | null {
  if (!hasIdLabel(x) || !Array.isArray(x.blocks)) return null;

  return { id: x.id, label: x.label, blocks: uniqueById(x.blocks.map(parseBlock)) };
}

function parsePersp(x: unknown): DashboardPersp | null {
  if (!hasIdLabel(x) || !Array.isArray(x.tabs)) return null;

  return { id: x.id, label: x.label, tabs: uniqueById(x.tabs.map(parseTab)) };
}

/**
 * 存档 → 数据(文件可以手改,内容不可信)。坏的那一项单独丢掉、其余照留:
 * 一张图的格式过期了,不该连累整份看板一起没
 */
export function parseDashboard(x: unknown): Dashboard {
  if (!isObj(x) || x.v !== 1 || !Array.isArray(x.perspectives)) return EMPTY_DASHBOARD;

  return { v: 1, perspectives: uniqueById(x.perspectives.map(parsePersp)) };
}

/** 原始存档里一共几项(视角 + 横 tab + 图),只数外形是数组的那几层 */
function countRaw(x: unknown): number {
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const field = (v: unknown, k: string) => (isObj(v) ? v[k] : undefined);

  return arr(field(x, 'perspectives')).reduce<number>(
    (n, p) => n + 1 + arr(field(p, 'tabs')).reduce<number>((m, t) => m + 1 + arr(field(t, 'blocks')).length, 0),
    0,
  );
}

function countParsed(d: Dashboard): number {
  return d.perspectives.reduce((n, p) => n + 1 + p.tabs.reduce((m, t) => m + 1 + t.blocks.length, 0), 0);
}

/**
 * 解析时少显示了几项(视角 / 横 tab / 图都算一项;坏的那项下面带的也算进去)。文件是手改的,> 0 就在页面上报出来,
 * 免得写错一处、那块悄悄不见了没人发现
 */
export function droppedCount(raw: unknown, parsed: Dashboard): number {
  return countRaw(raw) - countParsed(parsed);
}
