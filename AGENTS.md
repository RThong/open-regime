# OpenRegime(仓库 open-regime,原名 my-trading-view;本地文件夹仍叫 my-trading-view)— agent 指南

个人用的美股市场状态监控盘(类 TradingView)。**Bun + TypeScript 全栈**(前后端都是 TS),
不要引入 Python 工具链。EOD 天级数据,看板本地单机跑,SQLite 单文件 `data/mtv.db`。

**库只由 GitHub Actions 写**(2026-12-02 起,私有仓库 `market-snapshots` 的 `db.yml`,存它的 `db` Release;见 `docs/db-on-github.md`)。
本机的 `data/mtv.db` 是下载来的副本(`scripts/pull-db.sh`,launchd `com.mtv.pull` 每小时 + `bun run dev` 启动时;公司那台不装 launchd、只在 dev 启动时拉):**本机跑 job / `--backfill` 只写本机副本,
最多一小时后被下一次 pull 盖掉**,只适合调试。各源的回填命令(`--backfill` 等)要在 Actions 上跑 —— `db.yml` 的 `jobs` 输入目前只认 daily / crypto / sec / eris_backfill(Eris 全历史文件补漏抓的天,2026-12-12 加),
其它源真要回填时再照它加入口。

## 数据源

**各源的取数方式、口径、踩坑、查过确认没有的,全在 `docs/data-sources.md`**(按源一行 + 踩坑段);改某个 fetcher / job、
或回答「某条序列从哪来」之前先读它那一行。选新源先查那里的「查过、确认没有的」和 `docs/data-sources-candidates.md`,别重复调查。
接新源 / 改源后同步更新那份文档(README 的源列表也要看一眼)。

跨源的两条原则:
- **能现拉的不落库**:源头随时能重拉全段的,读时现拉(拉失败沿用上一份;缓存位置与 TTL 按各源配置,行情类在 `server/live/market`);只有源头会丢历史、
  或要逐日逐篇抓的才落库(期权链快照、ICE / DTCC、ICE BofA 与 MOVE 镜像、认沽认购比、ISM 等)。
- **快照型源漏一天补不回**(期权链、ICE CDS、WSJ 市场日志、盛宝报价、JSCC 日元 OIS):失败要让当天后续触发点重跑(守卫按组判),别静默跳过。

## 图表(lightweight-charts)踩坑

- **图表**:用 BusinessDay(字符串日期)压掉周末空隙;跨标的共享 X 轴时先 `dropWeekends()`。
- ⚠️ **lightweight-charts 5.2 对数轴的 `priceScale().setVisibleRange()` 不换算**:`getVisibleRange()` 返回前把内部范围换回价格(还按 minMove 取整),`setVisibleRange()` 却把传入值原样当内部值 —— 对数轴的内部值是 `log10(价格 + coordOffset) + logicalOffset`(常数随价格区间变、只在自动缩放真正重算时更换)。直接传价格会把轴拉到 10^84、线消失(2026-12 浏览器实测)。要设对数轴范围用 `chart/logRange` 的 `probeLogFormula`(探测当前公式,别从外面按区间猜)+ `toLogRange`;拖线(`useLineDrag`)不走这条:对数的左 / 右轴交给原生拖,对数独立轴不支持纵向拖(只横向平移)。
- **lightweight-charts 图元的层级**:要画在 K 线之上(如画线的「置于顶层」),图元必须挂在 series 上(`series.attachPrimitive`)并让 paneView 的 `zOrder` 返回 `'top'`。
  ⚠️ **挂在格子上(`pane.attachPrimitive`)的图元,5.2 根本不读 `zOrder`**:一律在主画布上、先于 series 画,永远被 K 线盖住 ——
  类型文档却写着格级也支持 `'top'`(源码 `PanePrimitiveWrapper` 没实现 top / bottom 分层)。
  `hoveredSeriesOnTop`(lw 默认开)我们已在 `chart/core.ts` 的 `CHART_OPTIONS` 关掉:TradingView 悬停不改层级,开着时鼠标碰到竖线图层它就盖住 K 线。
  若重新打开它,挂靠的 series 要选这一格 `seriesOrder()` 最大的那条、层次一变就换挂:图元被命中时 lw 把挂靠的 series 当悬停源挪到最上层画,挂在别的 series(如背景色带)上,悬停画线时它会整片盖住 K 线。
  ⚠️ **`chart.removeSeries` 不会调挂在那条 series 上的图元的 `detached()`**(5.2 源码只在 `detachPrimitive` 里调):图元在 `attached` 里订阅的图表事件(如 `subscribeCrosshairMove`)就留在图上,
  回调里再取 `series.getPane()` 抛 `Value is null`,且图表库逐个调回调不 try/catch、排在后面的监听全收不到。删 / 重建 series(换画法)前没先 detach 的,要自己调 `prim.detached()`(见 `useAxisDecor`)。
  验层级时别用和 K 线同色的东西读像素(下跌标签与跌 K 线同为 `#ef4444`,读到红色分不出谁在上);要分画布读:`elementsFromPoint` 里第一块是顶层画布。


## 约定

- **出图**:`bun run render-chart <doc.json> <out.png> [--interval 1W] [--theme dark] [--size 1400x800] [--from 2022-12-01] [--to 2023-06-30]`(dev server 要开着;浏览器用本机装的 Google Chrome,没装要先装,或改脚本里的 channel)。doc.json 是编辑器「查看 JSON」那种 ChartDoc,出来的图同编辑器「导出图片」;序列 id 用注册表 id 或 `yh:<Yahoo 代码>`;doc 里可带 `range: { from, to }` 定可视区(命令行 `--from` / `--to` 压过它)。要画图给人看时用它,别另起 matplotlib 重画(样式会和看板分家)。
- **dev server 端口**:默认 API 3000 / 前端 5173,可在 `.env` 配 `API_PORT` / `WEB_PORT`(vite 代理、`render-chart` 都跟着读;前端 `strictPort`,被占直接报错)。多个 worktree 同时开时,各自 `.env` 错开端口。
- **看板定义存仓库文件,其余界面状态在浏览器里**:看板(竖栏内置视角下面那几个视角 / tab / 图,`pages/dashboard`;以后内置 tab 也要迁过来、不再写在代码里)定义在 `data/dashboard.json`(进 git,换机器 pull 即同步;`/api/dashboard` 只读,见 `server/routes/dashboard`)。**页面只读、不往回写**(用户 2026-12-02 定:看板只经 AI 改文件,不在页面上改):要改看板就直接改这个文件(格式 = `{ v: 1, perspectives: [{ id, label, tabs: [{ id, label, blocks: [{ id, kind: 'chart', doc: ChartDoc } | { id, kind: 'industryMonitor' }] }] }] }`;`industryMonitor` = 产业监控页头卡片,代码写好、只引用不带配置,见 `web/views/industryMonitor`;id 进地址栏、别随便改),页面刷新即生效;文件读不出或有项格式不对,页面红条报出来。2026-12-02 前存 localStorage(`mtv:customTabs`),已迁完。地址栏 hash 记当前位置(内置 `#/<视角>/<tab>`、看板 `#/c/<视角>/<tab>`,见 `web/hooks/route.ts`;改 tab id 会让旧书签回默认页);图表编辑页存档、画线工具偏好仍存 localStorage(`mtv:*` 键),换浏览器 / 清站点数据就没了。
- **迁移里删数据一律走 `pruneRows`**(`storage/db.ts`,登记进 `pruned` 表):Actions 上传前的校验(`market-snapshots` 的 `db/check.ts`)每张表只给 1% 余量,直接 `DELETE` 多了会被当坏库拦下、之后每轮都传不上去。见 `docs/db-on-github.md`。
- 改完代码跑 `bun run check`(= typecheck + `bun test` + `bun run lint`)。lint 是 **Biome**(lint + format 二合一,
  `react-hooks/exhaustive-deps` 为 error;带 `--error-on-warnings`,有 warning 也算失败)。因 typescript-eslint 不支持项目用的 TS7,
  lint 用 Biome/oxlint 这类 Rust 工具(不依赖 typescript 包)。**不要自动 git commit**,等用户发话。
- `git push` 前 `.githooks/pre-push` 自动跑 `bun run check`,不过就拦下(`bun install` 时 `prepare` 脚本设 `core.hooksPath`,
  已设过别的值则不覆盖;临时跳过用 `--no-verify`)。⚠️ 它检查的是**工作区**,不是要推送的提交 —— 工作区不干净时会提示。
- 注释用中文。声明式优先于命令式 `for` 循环。
- **报警阈值只写在 `src/shared/alertRules.ts`**(分位带的风险端、常态带、警戒线):固定面板图层用 `...ruleMarks(id)` 取,别在 `docs.ts` 里手写 `percentile` / `refLines`(`views/chartDoc/ruleMarks.test.ts` 会拦)。改切点 / 含义就把规则的 `version` +1(存档按版本区分)。分位规则的 `since` 缺省 2018-01-01(`pctl` 里的 `PCTL_SINCE`):序列放长到全历史时切点不跟着变;图上分位色带也只染 `since` 之后的点,更早的只画走势(P5 / P95 横线照常全图)。逐日状态(扫描用,截到当天、带滞后带)见 `shared/calc/ruleState.ts`。
- **无前视(派生序列不看未来)**:新写派生序列 / 指标 / 规则状态,某天的值只能用**截到那天**的数据 —— 滚动窗口或扩张窗口(同 `shared/calc/ruleState`、`backtest/signal` 的分位),不做全样本标准化 / 全样本回归。
  ① **低频序列按发布日对齐**:FRED 等源的日期是**数据所属期**(CPI 记数据月、GDP 落季末),展示可以照用;但凡拿去和日线逐日比(回测、扫描、「那天能看到什么」)要按发布日错开 —— 有现成发布日的用 `coreCpiRelease` / `corePceRelease`,没有的至少按源的常规发布滞后推后。
  ② **非用全样本不可时写明「会重算历史」**:注释里写,序列描述里也写(如图上 P5 / P95 分位带按整段历史算,只供看图,扫描 / 存档走 `ruleState` 的截到当天口径)。
  ③ **源头会事后改写的序列**(HLW / 中島的模型估计、Shiller E10 的近几月插值、ISM 回填拼接、EIA 周报修订等,见 `docs/data-sources.md` 各行):本身就不是「当时看到的值」,回测用时要意识到这一层,不能拿来论证「当时市场定价错了」。
- **回测一律走 `bun run backtest <策略 id> [--grid] [--strict] [--cash-yield]`**(`scripts/backtest.ts` 取数 → `src/server/backtest`),别另写临时脚本:口径锁在引擎里。加策略 = `backtest/strategies/` 写策略文件并登记进 `index.ts` + `scripts/backtest.ts` 的 `LOADERS` 加取数函数(计算目录不取数)。策略文件只写「原始输入 → 每天目标权重」;引擎表达不了的私有叠加层(如 vixTerm 的 put 腿)走 `overlay`,同样按成交档延迟决定。
  ① **成交时点不由策略定**,两档总是并排出:`close` = 信号当天收盘价成交(用户的实际做法:前一天看板 + 盘中估算,收盘前下单)、`nextClose` = 次日收盘成交(只看前一天看板);次日开盘没做(缺复权开盘价)。
  ② **记账**:只在目标权重变化那天调仓、之间持仓漂移(不是每天再平衡);成本按实际买卖金额收单边 bp;现金收益默认按 0,`--cash-yield` 改按 SOFR(2018-04 前接联储目标区间中值,ACT/360),报告头写明用的哪个。
  ③ **时点校验**:每次运行把原始输入按「可得日」截断重跑、比对当天决定,不一致就不出结果;发布晚于标签日的序列要在策略的 `avail` 里登记,否则查不出。`--strict` 逐日查(慢,改了策略算法后跑一次)。
  ④ **研究者后见**(看着历史定参数)消除不了,只量化:策略登记 `decidedAt`(改规则 / 参数就同时改它和 `version`),报告分段里「定稿后」才是样本外;`--grid` 看参数敏感性;固定变体(消融)默认全部输出,别只报最好的;报告的「多起点」(每季度第一天空仓起跑)看起点敏感性,「变体对主变体」把净值差拆到持仓不同的各段;策略可登记 `segments`(事件窗)另出一张段内收益 / 回撤表。
  ⑤ **页面 / 注释里引用的回测数字要注明出处**(哪个策略、哪档成交),能用 `bun run backtest` 重算。
- **目录按「纯计算 / 业务」划界,业务再按视角(路由)分**:纯计算放 `web/chart`、`shared/calc`、`shared/indicators`、
  `server/analytics`、`server/backtest`(允许循环),按谁在用分:前后端都用 → `shared/calc`,只后端用 → `server/analytics`,只前端用 → `web/chart`。
  **指标单独放 `shared/indicators/`**(同 Pine 脚本:只依赖数据和参数,不碰页面 / 图表库 / 数据库;一个指标一个文件,定义 + 它自己的算法,`index.ts` 汇总,`ta.ts` 放 ema / rsi 这类基础函数),
  前端只管怎么画(`web/views/chartDoc` 展开子线、渲染),服务端报警 / 回测也能直接用。这里不许 import `web/`(涨跌色等共用常量放 `shared/colors`)
  (交易日历 / 月度到期日这类日期计算也算纯计算,别放 `jobs/`;job import fetcher,反之不行:fetcher 别 import `jobs/`);前端业务里跨视角复用的视图放 `web/views/`,
  只属于某个视角的 tab 定义 / regime 配置(`docs.ts`,每个 tab 一份 ChartDoc,与图表编辑器同一格式)/ 组件放 `web/pages/<视角>/`。业务代码禁循环由 Biome 插件
  `biome-plugins/no-loop.grit` 按目录执行(范围见 `biome.jsonc`):计算逻辑夹在业务文件里就拆进计算目录,别加 `biome-ignore`。
  `web/chart` 里实现 lightweight-charts 插件接口(`ISeriesPrimitive` / `IPanePrimitive`,自绘图元)的放 `web/chart/primitives/`:
  只管怎么画、不认 ChartDoc,算画什么 / 挂哪条线由 `views/` 的 hook 做(如 `useAxisDecor` → `primitives/axisDecor`)。
  同一功能的纯计算留在 `web/chart`、同名放(如画线:`chart/drawings` 算命中 / 光标,`chart/primitives/drawings` 画)。
- **UI 组件库:shadcn/ui**(base-nova 风格,底层 Base UI `@base-ui/react`),组件源码在 `src/web/components/ui/`(拷进来归自己,可改),
  类名合并 `cn` 在 `src/web/lib/utils.ts`(clsx + tailwind-merge),颜色变量在 `styles.css` 的 `@theme inline`(映射到 neutral 色阶)。
  **明暗主题**(顶栏切换,`hooks/theme.ts`):浅色 = `:root[data-theme="light"]` 把 neutral 色阶整条翻成暖白、几档强调色换深色号,
  所以写界面**只用 `neutral-*` 表达明暗层级,别写 `white` / `black`**(不会翻);画布(lightweight-charts)读不到 CSS 变量,
  颜色走 `chartThemeOptions`,新建图的地方要并上它并在主题变化时 `applyOptions`。加组件:`bunx shadcn@latest add <名字>` 后**检查 styles.css 是否被塞进 `:root` 变量 / `body` 全局样式**,有就删掉(有意保留的只有 `:root { color-scheme: dark }`(原生控件靠它取深色)和 `:root[data-theme="light"]` 浅色色阶块)、
  缺的变量照现有写法补进 `@theme`;组件里的图标占位换 lucide。⚠️ CLI 实测会:把 `cn` 写成 `from "cn"` 并装 npm 上同名的无关包
  (改回 `@web/lib/utils`、`bun remove cn`)、漏装 `class-variance-authority`、多装 `date-fns`(react-day-picker 自带)。
  ⚠️ 组件里的 `dark:` 分支要**拍平成基础类**:`dark:` 变体恒定生效(浅色靠翻色阶,不靠 `dark:`),而 `dark:x` 与调用方传的同属性类 tailwind-merge 判不出冲突、
  CSS 里 `dark:` 排后面总是赢,调用方的激活色就盖不掉(见 `ui/button.tsx` 顶部)。`md:text-sm` 这类响应式变体同理(会盖掉调用方的 `text-xs`),也拍平。
  ⚠️ 模板按新版 Base UI 写,对不上已装的 1.9:①`data-vertical:` / `group-data-horizontal/…` 匹配不上(1.9 只输出 `data-orientation`),
  要改写成 `data-[orientation=…]:`;②tabs / toggle-group 的 `orientation` 只写进 `data-orientation`、没传给 Base UI(竖排键盘导航和 aria 都错)。
  加完组件在浏览器里量**激活 / 悬停 / 禁用 / 展开**各态的计算样式,别只看能不能点。手写组件正在分批迁到组件库。
- **有意锁死版本的依赖**(package.json 写不了注释,记在这里,别顺手改成 `^`):`@biomejs/biome` —— lint 带
  `--error-on-warnings`,新的小版本若新增 / 升级 warning 规则,代码没动也会让 check 和 pre-push 失败;两个 Grit 插件也只在这个版本测过,
  升级前先跑 `bun test biome-plugins`。`@base-ui/react` —— shadcn 模板跟着
  Base UI 版本写,自动升级可能悄悄弄坏组件样式(1.9 就和模板的 `data-vertical` 对不上),升级要手动做并在浏览器里过一遍组件;
  `fancy-canvas` —— 必须和 `lightweight-charts` 依赖的版本完全一致(升 lightweight-charts 时一起核对),否则装出两份、类型对不上。
- **`bun audit`**:yahoo-finance2 自带的 MCP SDK 链(express / qs / body-parser 等)上的漏洞,修复版都在上游声明的
  范围内,lock 已刷到修复版,不需要 `overrides`;再报出来就 `bun update <直接依赖>` 刷 lock,别加全局 overrides(它会悄悄压住
  以后其它依赖要的别的主版本)。
- 秘密只在 `.env`(gitignored):`FRED_API_KEY`、`EIA_API_KEY`、`ESTAT_APP_ID`、`SEC_USER_AGENT`(SEC 要求真实联系方式)、`DART_API_KEY`、`TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`(报警推送,`server/notify/telegram`;daily 搬到 Actions 时也要加进 Secrets);定时任务用到的 FRED / SEC / DART 三个另配在 `market-snapshots` 的 Actions Secrets。
- **相关仓库与公开 / 私有的判断**:看**存不存第三方原始数据**,存就私有,只发自算聚合就可以公开。
  - `RThong/market-snapshots`(**私有**):存 CBOE 期权链 / ICE CDS / MOVE / WSJ / Deribit 的原始快照(`data` 分支)、整份库(`db` Release,含授权数据)、Actions 日志也会打印抓到的数据 —— 公开就等于转发别人的数据(详见 `docs/db-on-github.md`)。
    副作用:GitHub 自带定时在私有仓库不触发或晚约 5 小时,只能靠 cron-job.org 调 `workflow_dispatch`。
  - `RThong/market-breadth-data`(**公开**,2026-12-02 建,本地 `~/Desktop/workspace/project/market-breadth-data`):无幸存者偏差的指数宽度数据集(标普 500 / 纳指 100 宽度、标普按行业拆分、成分历史),只发自算的家数 / 占比与成分名单,不存任何价格,所以能公开。
    触发:**cron-job.org 每周一~五 22:30 UTC 调 `daily.yml` 的 `workflow_dispatch`**(GitHub 自带定时基本不触发,留作备用;专用 fine-grained token ⚠️ **2027-11-16 到期**,比 `market-snapshots` 那个早一天,到期前续好换进任务的 `Authorization` 头)。每轮重算最近 5 个交易日,漏一天下一轮自动补。
    本项目读时现拉它的 JSON(只注册序列、没上固定面板),见 `docs/data-sources.md`「market-breadth-data」行。
