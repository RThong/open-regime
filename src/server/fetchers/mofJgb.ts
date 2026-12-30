// 日本财务省(MOF)JGB 收益率曲线:官方免费 CSV,日频 15 档(含 2Y)。历史文件到上月末 + 当月文件拼接。
import { fetchWithTimeout } from './http';

export type JgbCurve = { tenors: string[]; series: Record<string, { date: string; value: number }[]> };

const MOF_BASE = 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// YYYY/M/D → YYYY-MM-DD(个位补零);非法返回 null。
function toIso(d: string | undefined): string | null {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec((d ?? '').trim());
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
}

/** 解析 MOF CSV 文本 → tenor→序列。两行表头;缺值 '-' 跳过;since 过滤;去 BOM。 */
export function parseMofJgbCsv(text: string, since: string): JgbCurve {
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const headerIdx = lines.findIndex((l) => l.startsWith('Date,'));
  // 回 200 但不是 CSV(维护页 / 改版)也必须抛:当成空结果会盖掉缓存里的好数据
  if (headerIdx < 0) throw new Error('MOF 国债 CSV:找不到表头(维护页或版式变了)');

  const tenors = lines[headerIdx]
    .split(',')
    .slice(1)
    .map((s) => s.trim());
  const rows = lines.slice(headerIdx + 1).flatMap((line) => {
    const cols = line.split(',');
    const date = toIso(cols[0]);
    return date && date >= since ? [{ date, cols }] : [];
  });
  const series: Record<string, { date: string; value: number }[]> = Object.fromEntries(
    tenors.map((t, i) => [
      t,
      rows.flatMap(({ date, cols }) => {
        const raw = cols[i + 1]?.trim();
        if (!raw || raw === '-') return [];
        const v = Number(raw);
        return Number.isFinite(v) ? [{ date, value: v }] : [];
      }),
    ]),
  );
  return { tenors, series };
}

/** 拉全历史 + 当月 CSV 并合并(当月覆盖同日),since 过滤。 */
export async function fetchJgbCurve(since = '2018-01-01'): Promise<JgbCurve> {
  // 非 2xx 必须抛:不然错误页被当 CSV 解析成空,当月数据静默消失、结果却看似齐全(会被路由缓存存 6h)。
  const get = (path: string) =>
    fetchWithTimeout(`${MOF_BASE}/${path}`, { headers: { 'User-Agent': UA } }).then((r) => {
      if (!r.ok) throw new Error(`MOF ${path}: ${r.status}`);
      return r.text();
    });
  const [hist, cur] = await Promise.all([get('historical/jgbcme_all.csv'), get('jgbcme.csv')]);
  const h = parseMofJgbCsv(hist, since);
  const c = parseMofJgbCsv(cur, since);

  const tenors = h.tenors.length ? h.tenors : c.tenors;
  const series: Record<string, { date: string; value: number }[]> = Object.fromEntries(
    tenors.map((t) => {
      // 当月排在后面,同日覆盖全历史
      const byDate = new Map([...(h.series[t] ?? []), ...(c.series[t] ?? [])].map((p) => [p.date, p.value]));
      return [t, [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, value }))];
    }),
  );
  return { tenors, series };
}
