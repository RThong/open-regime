# 库放 GitHub、由 Actions 写

> 2026-12-02 起的现状说明。搬库的计划与过程见 git 历史(本文 2026-12-03 前的版本)。

## 谁放什么

- **`RThong/open-regime`(本仓库,公开)**:全部抓取 / 计算代码。workflow 与库都不能放这里:公开仓库的 Release 人人能下,库里有授权数据,Actions 日志也公开。
- **`RThong/market-snapshots`(私有)**:
  - `db.yml` + `db/`(`release.sh` 上传下载与轮转、`check.ts` 上传前校验):**唯一写库的地方**。每轮 checkout `open-regime` 的 main 最新代码 → 下最新库 → 跑 job(默认 `auto`:每天 `crypto` + `sec`,JST 周二~周六且 JST 7 点后另跑 `daily`;手动触发可指定)→ 校验 → 传回 `db` Release。所以改抓取逻辑照旧在本仓库改、推送,下一轮就用上。
  - `fetch.sh` + `data` 分支:快照存档,见下「存档层」。
- **本机只读**:`scripts/pull-db.sh` 下最新那份(launchd `com.mtv.pull` 每小时 + 登录时跑,`bun run dev` 启动前也跑;只算醒着的时间,睡眠后最多晚 1 小时;公司那台不装 `com.mtv.pull`,只在 `bun run dev` 启动时拉,想看新数据就重启 dev,用户 2026-12-03 定)。`gh` 的活动账号要是 RThong,切到别的账号拉库会 404。
  ⚠️ **库里只有落库的序列**:读时现拉的(FRED / EIA / e-Stat 等,见 docs/data-sources.md 取数总览)每台电脑都要在自己的 `.env` 配 key,没配就整条归 unavailable(2026-12-03 公司那台 `.env` 三个 key 为空,流动性 tab 全空;HY 利差能出是因为库里有镜像兜底)。**本机跑 `bun run job:*` / `--backfill` 只写本机副本**,等云上出了新附件、下一次拉库就被盖掉(本地 `-wal` 非空时拉库拒绝替换,先停 dev),只适合调试。

## 触发

- **主**:每轮 snapshot(存档)跑完接着跑(`workflow_run`;snapshot 由 cron-job.org 在 UTC 22:07 每天 / 23:17 工作日调)。
- **补**:cron-job.org 每天 UTC 03:00 / 11:00(JST 12 / 20 点)调 `workflow_dispatch`,补美东夜里 / 次日才发布的源(认沽认购比、VIX 分解、FRED 等)。
- 推 `db/**` / `db.yml` 也会跑一轮。当天已成功的组自己跳过,多跑无害 —— **前提是不在美东数据发布前跑**:daily 按 JST 日期判「当天已成功」,午夜后、美东前一天的数还没发时跑,各组拿着旧数记成功,当天之后几轮全跳过。所以 auto 在 JST 7 点前不跑 daily。
- **不设 GitHub 自带 `schedule`**(2026-12-12 删):私有仓库里不触发或晚约 5 小时。2026-12-10 UTC 13:00 那条拖到 16:29(= JST 12-11 01:29),ICE / Eris / SPX 25Δ / DTCC / Ornn 整天停在 12-09。
- **想现在就抓一轮**:`gh workflow run db -R RThong/market-snapshots`,跑完(`gh run list -R RThong/market-snapshots -w db`)再 `bash scripts/pull-db.sh`。
- 额度:三个任务一轮约 3 分钟,每月约 200 分钟,私有仓库免费 2000。
- 各组成败照旧记在库里的 `job_run`,看顶栏状态灯 / 数据健康页;整轮挂了看 Actions 页。

## 备份与校验

- **不用 git 存库**:SQLite 二进制每次全量,仓库越滚越大;Release 附件不累积。只用一个叫 `db` 的 Release(新建 Release 会给关注者发通知,传附件不会)。
- **两级轮转**:`mtv-<JST 日期>-<HHMM>.db.gz` 逐日(同一天只留最后一份)留最新 14 份 + `mtv-w-<ISO 周>.db.gz` 每周第一次上传时落一份、留最新 12 份(按份数不按天数,中间有天没传上去就往前多留),防的是「库被悄悄写坏、几周后才发现」。
- **上传前校验**(`check.ts`):`integrity_check` = ok,且每张表行数比下载时少的不超过 1%(超过才拦);不过就不上传,线上仍是上一份好的 —— Actions 是唯一写库处,坏库一传上去所有电脑拉到的都是坏的。
  ⚠️ 迁移里**有意删行**(换源、清旧序列)必须走 `storage/db.ts` 的 `pruneRows`(删除量登记进 `pruned` 表,校验时扣掉)。直接 `DELETE` 超过 1% 会被拦,且每轮都从旧库重来、迁移再删一遍,**库从此传不上去**。
- **回滚**(未演练;`release.sh upload` 不跑 `check.ts`,也不会覆盖本周已有的周备):
  1. `gh workflow disable db -R RThong/market-snapshots`,确认没有正在跑的(`gh run list -R RThong/market-snapshots -w db`):手动上传不受 `concurrency` 管,并发会互相盖。
  2. 挑写坏之前最后一份好的(逐日或周备),`gh release download db -R RThong/market-snapshots -p <附件名>`,`gunzip` 成 `mtv.db`。
  3. 删掉写坏之后传上去的逐日**和周备**附件(`gh release delete-asset db <附件名> -R RThong/market-snapshots -y`)。
  4. 在 `market-snapshots` 克隆里:`TZ=Asia/Tokyo RUNNER_TEMP=$(mktemp -d) bash db/release.sh upload <解开的 mtv.db>`,传成今天的逐日附件(本周周备刚删的话会顺带重建)。
  5. `gh workflow enable db -R RThong/market-snapshots`。之后缺的那几天:快照型 14 天内由存档补回,现拉 / 增量的源自己补。
- iCloud `mtv-backups` 是搬库前的旧备份,2027-02 下旬 Release 攒满 12 周后删。

## 存档层(`fetch.sh` + `data` 分支,长期保留)

收盘后用几行 curl 把只有当天能拿、过后补不回的原始数据(CBOE 期权链、ICE CDS / CDX、MOVE、WSJ 市场日志、Deribit)存进 `data` 分支(只留 14 天),再触发 `db.yml`。job 先把存档导入库:期权(CBOE / Deribit)存档已覆盖的「标的 | 交易日」不再自己抓;ICE / MOVE / WSJ 导入后照常再自己抓一次(`fetchers/snapshotArchive`,docs/data-sources.md「CBOE 延迟期权链」一节)。

当初为本机时刻不定而建,搬库后 `db.yml` 本身就在收盘后跑,理论上可撤。**2026-12-03 定长期保留**:抓与写库分开,写库那套 TS 代码出 bug 或校验拦住上传时,那天的快照还在存档里,修好后下一轮自动补进库;撤掉要改触发链和各 job 读存档的路径,约半天,正常使用毫无变化。

## 云上跑的已知情况

- 2026-11-19 在 Actions(美国 IP)真跑全部组,除已下线的 moomoo 外都拉得到;Binance 对美国 IP 回 451,但它是读时现拉、跑在本机看板,不受影响。
- Secrets(`market-snapshots` 上配):`FRED_API_KEY` / `SEC_USER_AGENT` / `DART_API_KEY`。EIA / e-Stat 是读时现拉,不用放;将来报警推送(ROADMAP L4)要加 `TELEGRAM_*`。
- workflow 设 `TZ: Asia/Tokyo`,「当天已成功即止」与附件日期都按 JST;`concurrency` 一次只跑一轮(并发会后传盖先传)。
