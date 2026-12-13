// 看板横 tab 的内容:一列只读块(图,或代码写好的固定卡片)。页面不改看板,改看板 = 改 data/dashboard.json 再刷新。
// 想拿某张图去试改,用图右下角的「在编辑器中打开」(复制到图表编辑页,不影响这里)。
import type { Interval } from '../../hooks/interval';
import { DocChart } from '../../views/chartDoc/DocChart';
import { IndustryMonitor } from '../../views/industryMonitor/IndustryMonitor';
import type { DashboardTab } from './dashboard';

export function DashboardTabPage({ tab, interval }: { tab: DashboardTab; interval: Interval }) {
  if (tab.blocks.length === 0) return <p className="text-sm text-neutral-500">这个标签还没有图。</p>;

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto">
      {tab.blocks.map((b, i) =>
        b.kind === 'industryMonitor' ? (
          // 卡片按内容高度,不占满一屏
          <section key={b.id} className="flex-none">
            <IndustryMonitor />
          </section>
        ) : (
          // 每张图占满滚动区可见的整个高度(= 窗口减去顶栏和横 tab 栏,随分辨率走);多张图往下滚
          <section
            key={b.id}
            className="flex h-full min-h-[480px] flex-none flex-col rounded border border-neutral-800 p-2"
          >
            <span className="truncate pb-1 text-sm text-neutral-300">{b.doc.title ?? `图 ${i + 1}`}</span>
            <div className="min-h-0 flex-1">
              <DocChart doc={b.doc} interval={interval} pageScroll />
            </div>
          </section>
        ),
      )}
    </div>
  );
}
