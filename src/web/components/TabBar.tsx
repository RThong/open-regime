import { Tabs, TabsList, TabsTrigger } from './ui/tabs';

type Tab = { id: string; label: string };

type Props = {
  tabs: Tab[];
  active: string;
  onChange: (id: string) => void;
  vertical?: boolean;
};

// 激活 / 悬停样式。shadcn tabs 默认是灰底胶囊,这里改回原来的「激活 neutral-700 底」样式。
// 激活阴影写在 group-data-[variant=default]/tabs-list:data-active: 变体下,要用同一个变体前缀才盖得掉
const TRIGGER =
  'h-auto flex-none rounded border-0 px-3 py-1.5 text-sm font-normal text-neutral-400 hover:bg-neutral-800 hover:text-neutral-50 ' +
  'data-active:bg-neutral-700 data-active:text-neutral-50 data-active:hover:bg-neutral-700 ' +
  'group-data-[variant=default]/tabs-list:data-active:shadow-none group-data-[orientation=vertical]/tabs:justify-center';

export function TabBar({ tabs, active, onChange, vertical }: Props) {
  // 单视图视角:横排只有 ≤1 个 tab 时不渲染(不显示孤零零一个横 tab)。竖排不受此限。
  if (!vertical && tabs.length <= 1) return null;

  const trigger = (t: Tab) => (
    <TabsTrigger key={t.id} value={t.id} className={TRIGGER}>
      {t.label}
    </TabsTrigger>
  );

  if (vertical) {
    return (
      <Tabs orientation="vertical" value={active} onValueChange={(v) => onChange(String(v))} className="w-full">
        <TabsList className="w-full items-stretch gap-1 rounded-none bg-transparent p-0">{tabs.map(trigger)}</TabsList>
      </Tabs>
    );
  }

  return (
    <Tabs value={active} onValueChange={(v) => onChange(String(v))} className="border-b border-neutral-800 px-6 py-2">
      <TabsList className="flex w-full flex-wrap justify-start gap-1 rounded-none bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-auto">
        {tabs.map(trigger)}
      </TabsList>
    </Tabs>
  );
}
