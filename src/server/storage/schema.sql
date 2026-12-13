-- 瘦身为"只剩期权"后,丢弃旧的行情/宏观表(本地库里可能还残留历史数据)。
-- IF EXISTS 保证幂等:首次 migrate 删除,之后为 no-op。
DROP TABLE IF EXISTS quote_eod;
DROP TABLE IF EXISTS macro_series;
-- 标的现货 OHLC 2026-11-17 起改读时现拉(server/live/market),旧表 2026-11-24 清掉
DROP TABLE IF EXISTS price_eod;

-- job 落库的单值日序列 (series_id, obs_date, value):VX 合约、ICE / DTCC CDS、认沽认购比、ISM、Eris OIS 等源头会丢历史或要逐日抓的。
-- 标的现货价不放这(读时现拉,见 server/live/market);RV/VRP 读取时按窗口现算,不预存。
CREATE TABLE IF NOT EXISTS market_series (
    series_id   TEXT NOT NULL,
    obs_date    TEXT NOT NULL,
    value       REAL NOT NULL,
    fetched_at  TEXT NOT NULL,
    PRIMARY KEY (series_id, obs_date)
);
CREATE INDEX IF NOT EXISTS idx_market_series_date ON market_series(obs_date);

CREATE TABLE IF NOT EXISTS job_run (
    run_id            INTEGER PRIMARY KEY AUTOINCREMENT,
    job_name          TEXT      NOT NULL,
    started_at        TEXT      NOT NULL,
    finished_at       TEXT,
    status            TEXT      NOT NULL,
    records_written   INTEGER,
    error_message     TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_run_started ON job_run(started_at);

CREATE TABLE IF NOT EXISTS schema_version (
    version       INTEGER PRIMARY KEY,
    applied_at    TEXT    NOT NULL
);

-- source:数据来源(cboe / deribit;2026-11-30 前的历史行有 moomoo)。普通列,作 provenance(记录实际跑的 fetcher),
-- 不进主键——今天一标的=一源,(underlying, snapshot_date) 已唯一。真要同标的多源
-- 交叉验证时,届时再做一次「source 进主键」的重建迁移。
CREATE TABLE IF NOT EXISTS option_snapshot_25delta (
    underlying       TEXT    NOT NULL,
    source           TEXT    NOT NULL,
    snapshot_date    TEXT    NOT NULL,
    call_iv          REAL    NOT NULL,
    put_iv           REAL    NOT NULL,
    skew             REAL    NOT NULL,
    fetched_at       TEXT    NOT NULL,
    PRIMARY KEY (underlying, snapshot_date)
);
CREATE INDEX IF NOT EXISTS idx_opt25_date ON option_snapshot_25delta(snapshot_date);

CREATE TABLE IF NOT EXISTS option_chain_raw (
    underlying       TEXT    NOT NULL,
    source           TEXT    NOT NULL,
    snapshot_date    TEXT    NOT NULL,
    expiry           TEXT    NOT NULL,
    underlying_price REAL,
    chain_json_gz    BLOB    NOT NULL,
    fetched_at       TEXT    NOT NULL,
    PRIMARY KEY (underlying, snapshot_date, expiry)
);
CREATE INDEX IF NOT EXISTS idx_opt_chain_date ON option_chain_raw(snapshot_date);

-- SEC XBRL 单季财务事实(AI 链基本面锚)。存**单季已差分值**而非原始 YTD 累计:
-- 差分/去重/tag 选择都是有损判断,把判断结果落库并带上 tag_used/accn/filed 三个溯源列,
-- 出错时能直接看出是哪个 tag、哪次申报进来的。派生量(TTM 毛利率/capex/FCF)另写 market_series。
-- 季频、滞后 4~8 周、会因重述回改 —— 只 upsert 不删,重述后同主键覆盖。
CREATE TABLE IF NOT EXISTS sec_fundamentals (
    ticker       TEXT NOT NULL,
    period_end   TEXT NOT NULL,      -- YYYY-MM-DD,财报期末
    concept      TEXT NOT NULL,      -- revenue | cogs | ocf | capex | cloudRev(分部,只有申报实例里有)
    -- ⚠️ 单位是**基础货币单位**(元 / 新台币元 / 欧元),不是百万 —— 与派生出去的 market_series
    -- 差 1e6(deriveSeries 除以 1e6 对齐其它序列)。这里存原值是为了能逐位对着报表原文核。
    -- 币种由 shared/aiChain 的 currencyOf 决定,**这张表里不带币种列**:TSM 是新台币、
    -- ASML 是欧元、其余美元,跨公司比绝对值一定要先看币种(买方合计有同币种不变式咬着)。
    value        REAL NOT NULL,      -- 单季值(已差分),基础货币单位
    tag_used     TEXT NOT NULL,      -- 实际命中的 us-gaap tag
    form         TEXT NOT NULL,      -- 10-Q / 10-K
    accn         TEXT NOT NULL,      -- 申报号
    filed        TEXT NOT NULL,      -- 申报日,用于判重述
    fiscal_q     TEXT,               -- 日历季度,如 2026Q1
    fetched_at   TEXT NOT NULL,
    PRIMARY KEY (ticker, period_end, concept)
);
CREATE INDEX IF NOT EXISTS idx_sec_fundamentals_ticker ON sec_fundamentals(ticker);

-- SEC 融资科目的**原始事实,每个申报版本都留**(sec_fundamentals 只留链序赢、filed 最新的那个单季值,
-- 重述后旧值就没了,不能做 point-in-time 回测)。一行 = companyfacts 里的一条事实:哪个 tag、哪个期间、
-- 哪份申报(accn / filed)报的什么数。只存 analytics/secFundamentals 的 FIN_CHAINS 里那些 tag,
-- 期间是**原始的**(含 H1 / 9M / FY 累计),没差分、没补 0。目前没有读者,留着给回测。
CREATE TABLE IF NOT EXISTS sec_facts_raw (
    ticker       TEXT NOT NULL,
    tag          TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end   TEXT NOT NULL,
    value        REAL NOT NULL,      -- 基础货币单位(美元),同 sec_fundamentals
    form         TEXT NOT NULL,
    accn         TEXT NOT NULL,
    filed        TEXT NOT NULL,
    fetched_at   TEXT NOT NULL,
    PRIMARY KEY (ticker, tag, period_start, period_end, accn)
);

-- SEC submissions 的远端水位:每轮 job 无条件记「远端最新 10-Q/10-K 的申报日」(拉不拉
-- companyfacts 都记)。为什么单独存:光看 sec_fundamentals 分不清「这家还没到财报期」和
-- 「财报已交但 companyfacts 还没吃进」—— 各家财年季末天然错开两三个月,日期差本身不构成
-- 判据(实测 NVDA 的最新期落后 AMZN 整季是正常的:它下一季 8 月底才申报)。有了远端 filed,
-- 与本地 MAX(filed) 一比就是确定结论(前端滞后提示 2026-12 已撤,现在仅留作排查:查库看对方最新申报日)。
-- processed_filed 与 remote_filed 是**两件事**,不能合成一列:
--   · remote_filed  = 远端最新申报日,每轮无条件记 → 仅留作排查用(没有代码读它)。
--   · processed_filed = 我们已经把那一份处理完了(不管它有没有带来行)→ skip 判据靠它。
-- 分开是因为存在**不带财务 XBRL 的修订件**(只补 Part III 或重发附件的 10-K/A):它一行都不落,
-- 若拿 sec_fundamentals 的 MAX(filed) 当 skip 判据,水位永远追不上远端 → 天天重拉几 MB
-- companyfacts + 常驻黄灯,要等下一份 10-Q(最长约三个月)才自愈。
CREATE TABLE IF NOT EXISTS sec_watermark (
    ticker          TEXT NOT NULL PRIMARY KEY,
    remote_filed    TEXT NOT NULL,    -- submissions 里最新 10-Q/10-K(含 /A)的申报日
    processed_filed TEXT,             -- 已处理完的申报日;NULL = 还没处理过任何一份
    checked_at      TEXT NOT NULL
);

-- 迁移有意删行的登记(storage/db.ts 的 pruneRows)。Actions 上传前的校验(market-snapshots db/check.ts)要求每张表
-- 不比下载时少超过 1%,换源 / 清旧序列这类大删除会被当成坏库拦下、库从此传不上去;
-- 校验会把「这一轮新跑的迁移」登记的删除量扣掉。只增不删。
CREATE TABLE IF NOT EXISTS pruned (
    version     INTEGER NOT NULL,   -- 哪个 schema 版本的迁移删的
    tbl         TEXT    NOT NULL,
    n           INTEGER NOT NULL,   -- 删了多少行
    reason      TEXT    NOT NULL,
    pruned_at   TEXT    NOT NULL
);
