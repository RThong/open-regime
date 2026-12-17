import { resolve } from 'node:path';
import { Hono } from 'hono';
import { PROJECT_ROOT } from '../config';

/**
 * 看板定义(视角 → 横 tab → 图)的读取:文件 data/dashboard.json(进 git,换机器 pull 即同步)。
 * 只读:看板只靠改这个文件来改(手改 / AI 改),页面刷新即生效;页面不往回写,免得两边互相覆盖。
 *  · GET /api/dashboard → { doc };文件不存在时 doc 为 null
 * 内容只校验外形(v = 1、perspectives 是数组),逐项解析在前端 parseDashboard。
 */
export const DASHBOARD_PATH = resolve(PROJECT_ROOT, 'data', 'dashboard.json');

function isDashboard(x: unknown): boolean {
  return (
    typeof x === 'object' &&
    x !== null &&
    (x as { v?: unknown }).v === 1 &&
    Array.isArray((x as { perspectives?: unknown }).perspectives)
  );
}

export function dashboardRoute(path = DASHBOARD_PATH) {
  return new Hono().get('/', async (c) => {
    const f = Bun.file(path);
    if (!(await f.exists())) return c.json({ doc: null });

    // 改坏了要出声(页面上给红条),不能当成没有文件
    try {
      const doc: unknown = JSON.parse(await f.text());
      if (!isDashboard(doc))
        return c.json({ error: 'data/dashboard.json 外形不对(要 { v: 1, perspectives: [] })' }, 500);

      return c.json({ doc });
    } catch (e) {
      return c.json({ error: `data/dashboard.json 不是合法 JSON: ${(e as Error).message}` }, 500);
    }
  });
}
