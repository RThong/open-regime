# OpenRegime

A personal, local-only markets dashboard, organized as **vertical perspectives**
(a left rail) × horizontal sub-tabs:

- **期权 (Options)** — daily 25Δ IV + skew snapshot of QQQ / VIX / TLT / GLD / USO / IBIT
  (via CBOE's delayed-quote option chains; VIX is taken from a post-close GitHub Actions snapshot) and BTC
  (via Deribit), stored in SQLite. SPY uses Cboe's SPX 30-day constant-maturity 25Δ instead (history from 2022-09). Underlyings with a free volatility index (SPY/QQQ/GLD/USO/TLT/IBIT/SMH/BTC)
  also get implied-vs-realized + VRP panes; SMH (semiconductors) has VRP only — its option wings are too
  wide-quoted for a meaningful 25Δ skew.
  The spot candle pane carries TradingView-style overlays (EMA ribbon, Bollinger 2σ/3σ, hidden by default);
  MACD / RSI can be added as indicator layers — see [Indicators](#indicators).
- **Regime perspectives** — macro/market *regime* indicators pulled on demand from
  FRED / CBOE / CNN / Yahoo / Eris / JSCC / MOF+JPX / CFTC / Shiller / ICE / DTCC / FINRA / EIA / BOJ / Cabinet Office /
  Chicago Fed / Kansas City Fed / IMF PortWatch / Squeezemetrics / BRK / Coinbase / Ornn: **信用 · 流动性 · 情绪 ·
  宏观 · 能源 · 利率 · 日本 · 通胀 · 估值**, plus a **特色指标 → 攻防** tab (AI lives in the local dashboard file, see below)
  (XLP/QQQ offense-defense regime via ZigZag). Series with a trailing distribution add
  P5/P95 bands, a current-percentile badge, and red/green shading of extreme periods.

Each perspective (视角) owns a directory under [`src/web/pages/`](src/web/pages/) with its tabs and panel config;
[`src/web/perspectives.tsx`](src/web/perspectives.tsx) only assembles the rail. Each tab carries its own render factory. Built to track things TradingView doesn't expose
well (25Δ skew, a composite regime read, yield/OIS/JGB curves) in one local page.

## Tech stack

- **Runtime:** [Bun](https://bun.sh) (TypeScript end-to-end, no Node required)
- **Backend:** [Hono](https://hono.dev) on `Bun.serve` + `bun:sqlite`
- **Frontend:** React 19 + Vite + Tailwind CSS v4 + [Lightweight Charts](https://github.com/tradingview/lightweight-charts) v5
- **Tooling:** [Biome](https://biomejs.dev) for lint + format (Rust, no `typescript` dep → works with TS7, which typescript-eslint doesn't). `react-hooks/exhaustive-deps` is an **error**.
- **Data sources:**
  - CBOE delayed-quote option chains (no key; needs a `Referer` header) — ETF/index options (options only; spot prices come from Yahoo)
  - [Deribit](https://docs.deribit.com) public REST — crypto options + DVOL
  - CBOE public CSV — VIX/VXN/GVZ/OVX, VIX9D/VIX3M/VIX6M, VVIX, SKEW, DSPX, COR1M/COR3M/VIXEQ, VX1/VX3 futures, RXM (Risk Reversal) + SPX; fetched live per request from each index's first day (percentile alerts still calibrated from 2018)
  - CBOE VIX Decomposition (undocumented API behind the official tool page) — SPX 30-day constant-maturity 25Δ put / call IV, the SPY tab's skew (backfilled from 2022-09)
  - [FRED](https://fred.stlouisfed.org/docs/api/api_key.html) — rates · credit spread · net liquidity · repo · inflation (5y5y forward · sticky CPI · wages) · Kim-Wright term premium (needs a free API key)
  - NY Fed — HLW natural rate r\* (`current estimates` xlsx, quarterly) · ACM 10Y term premium (monthly CSV, the independent cross-check on Kim-Wright) · monthly Treasury purchase plans (reserve management vs reinvestment, parsed from the operating-details page); no key
  - [Treasury Fiscal Data](https://fiscaldata.treasury.gov/datasets/daily-treasury-statement/) — Daily Treasury Statement TGA closing balance (daily, T+1, from 2005-10; shown on its own, the net-liquidity formula still uses FRED's Wednesday `WDTGAL`)
  - [market-breadth-data](https://github.com/RThong/market-breadth-data) (own public dataset) — S&P 500 / Nasdaq-100 % above 50 / 200-day MA, 52-week highs / lows, A/D line, McClellan, and S&P sector % above 200-day; point-in-time constituents including delisted names (no survivorship bias)
  - Yahoo (`yahoo-finance2` v4) — **ETF spot OHLCV** (SPY/QQQ/GLD/USO/TLT/XLP/SMH/IBIT: split-adjusted, *not* dividend-adjusted — the same number TradingView shows by default; full history back to each fund's listing, fetched live in full on every read — not stored — so a future split can't leave two adjustment bases stitched together) · DXY (`DX-Y.NYB`) · MOVE (`^MOVE`) · oil futures (`CL/BZ/HO/RB=F`) · USD-JPY · S&P 500 and its equal-weight index (`^GSPC` / `^SPXEW`, the concentration ratio)
  - Eris — SOFR OIS par curve · JSCC — JPY (TONA) OIS settlement rates (daily PDF, no history on the source, stored from 2026-12-29) · MOF + JPX — JGB yields / JGB VIX · CFTC — JPY net positioning · Shiller — CAPE · CNN — Fear & Greed
  - [BOJ](https://www.boj.or.jp/research/research_data/gap/) — output gap + potential growth with its four contributions (official xlsx = zip+XML, quarterly, no key)
  - [Nakajima](https://github.com/jouchinakajima/program) (BOJ researcher, **personal model estimates, not a BOJ release**) — JGB 10Y term premium + expected short rate (daily, **nominal**; the two sum exactly to the MOF 10Y) and natural rate r\* with a 95% band (quarterly, **real** — never plot it against the nominal pair). Ships irregularly every 2-4 months; judge staleness by commit date, not by the data's last point
  - [ICE](https://www.ice.com/cds-settlement-prices/icc/single-name-instruments) — free public single-name CDS EOD settlement prices (AI 巨头 + Oracle)
  - [SEC XBRL](https://data.sec.gov) — quarterly company fundamentals (TTM gross margin / capex / FCF for the AI chain); needs `SEC_USER_AGENT`
  - SEC 6-K public exhibits — quarterly figures for foreign private issuers (TSMC / ASML) that don't file XBRL
  - [TWSE OpenAPI](https://openapi.twse.com.tw) — TSMC monthly revenue, official & key-free, out ~T+10; **the fastest read in the whole AI chain**, a month+ ahead of any quarterly filing (amounts in TWD thousands, dates in ROC calendar); missing months and history back to 2014-12 come from TSMC's monthly revenue 6-Ks on SEC EDGAR
  - [DART](https://opendart.fss.or.kr) (Korea FSS) — the *only* source for SK Hynix's four line items: its SEC side has no financial XBRL, and its 6-K only carries revenue / operating profit, so gross margin and FCF can't be derived from either; needs `DART_API_KEY`
  - [Ornn Compute Price Index](https://data.ornn.com/markets) — H100/H200/B200/B300 GPU rental prices from **executed neocloud trades** (volume-weighted, settled daily at 00:00 ET), key-free public REST; the free tier only serves the last 90 days, so a job stores it daily. Neoclouds only, no hyperscalers
  - [Bitstamp](https://www.bitstamp.net/api) public REST — BTC spot daily OHLC (spot, native UTC midnight cut, gap-free from 2012; Deribit's daily bars cut at 08:00 UTC and Yahoo's BTC-USD only starts 2014-09)
  - [US Treasury](https://home.treasury.gov/interest-rates-data-csv-archive) daily par yield + TIPS real yield CSV — nominal / real / BEI curves, published same day (FRED's DGS / DFII lag one business day)
  - [JSDA](https://market.jsda.or.jp) reference statistics + Japan Bond Trading (BB) — Japan 10Y real yield backed out of the latest inflation-indexed JGB's price, matched nominal, and BEI (daily, BB history from 2024-04)
  - [Westmetall](https://www.westmetall.com) — LME copper 3-month official price (yearly HTML tables, key-free; unofficial reprint, no SLA)
- **Scheduling:** GitHub Actions in a private repo runs three jobs and keeps the SQLite file as a Release asset (14 daily + 12 weekly copies, integrity- and row-count-checked before upload); each Mac only pulls it (see [docs/db-on-github.md](docs/db-on-github.md)). Jobs — **daily** (options · VX term structure · Eris OIS · ICE CDS / CDX · MOVE · ICE BofA mirror · put/call · ISM · SPX 25Δ · JGBi · DTCC), **crypto** (Deribit options · Ornn GPU rental index), and **SEC** (quarterly fundamentals). Each group records into `job_run`; a run whose required groups are already green for the day is skipped, so a single failing optional source can't make every trigger point re-run the whole job.

The end-to-end type safety from server routes to React components flows through
Hono's `hc<AppType>` typed client — there's no hand-written API client.

> **Options are snapshot-only.** The 25Δ series accumulates one point per trading day
> from first run forward — it cannot be backfilled (the 25Δ strike rolls daily).
> **Regime indicators are the opposite** — all historical series, so `/api/regime`
> pulls them on demand (zero storage) and caches the response in memory for 6h.

## Setup

```bash
git clone https://github.com/RThong/open-regime.git
cd open-regime
bun install

cp .env.example .env
$EDITOR .env                    # FRED_API_KEY / EIA_API_KEY (both free)

bun run db:migrate              # one-time (or skip: `bun run dev` pulls the full DB, needs `gh auth login` with access to the private repo)
```

CBOE option chains and Deribit need no key. The regime views
need `FRED_API_KEY` and — for the refinery/inventory tab — `EIA_API_KEY` (both free, email
signup); CBOE/CNN need nothing. See [docs/data-sources.md](docs/data-sources.md) for gotchas.

## Run the dashboard

```bash
bun run dev                     # Hono on :3000 + Vite on :5173 in one terminal
```

Ports default to 3000 / 5173; set `API_PORT` / `WEB_PORT` in `.env` to run several worktrees side by side.
Open <http://localhost:5173>. Ctrl-C kills both. For separate logs: `bun run dev:server` / `bun run dev:web`.

## Collect data

Jobs run on GitHub Actions (`gh workflow run db -R RThong/market-snapshots` to trigger one, then `scripts/pull-db.sh`).
Running them locally only writes your local copy, which the next pull overwrites — useful for debugging only.

```bash
bun run job:daily               # options (CBOE) + VX1/VX3 term + Eris SOFR OIS + ICE CDS + SPX 25Δ + JGBi + other stored groups
bun run job:crypto              # BTC options (Deribit) + GPU rental index — separate
bun run job:sec                 # SEC XBRL fundamentals — quarterly data, weekly cadence; add --force or TICKER... to override
```

If one group fails the others still run; each underlying is independent. **Most regime perspectives fetch live per
request** (FRED/Yahoo/CFTC/etc., cached 6h); ETF / BTC spot, the CBOE vol indices, DVOL and BRK
on-chain series are live too (1h cache, last good copy on failure). Only the stored series — options 25Δ, VX1/VX3,
Eris SOFR OIS, ICE / DTCC CDS, SPX 25Δ, JGBi, ISM, put/call, SEC fundamentals — are read from the DB by the
regime / yield-curve endpoints. `job:sec` compares SEC's `filed` dates first, so most weeks are a no-op.

## Keep the local DB in sync (macOS)

The DB is written only by GitHub Actions (`db.yml` in the private `market-snapshots` repo); the old
`com.mtv.daily` / `crypto` / `sec` agents were retired on 2026-12-02. Each Mac runs one agent,
`com.mtv.pull` (`./scripts/install-pull.sh` generates and loads it), which runs `scripts/pull-db.sh` hourly and at login:
it downloads the latest Release asset only if it changed, verifies it, swaps it in atomically and refreshes `reports/` CSVs.
`bun run dev` also pulls once before starting. Logs in `data/logs/pull-db.log`.
Job status: the status light in the top bar (per group) and the Data Health page (per series freshness); run logs are on the private repo's Actions page.

## Layout

```
src/
├── shared/                  types · marketCatalog (标的元数据单一真相源;前后端派生)
│   └── calc/                pure compute shared by both ends (stats · policyPath · oilRoll · zigzag · attackDefense · stampede · monthlyExpiry · freshness · ruleState)
├── server/
│   ├── index.ts             Hono app, exports AppType
│   ├── config.ts            option/price whitelists (derived from marketCatalog)
│   ├── swrCache.ts          stale-while-revalidate cache + disk snapshot (regime / yieldCurve routes)
│   ├── live/                market: read-time fetch of ETF / BTC spot, CBOE vol indices, DVOL, BRK (1h cache + disk snapshot)
│   ├── routes/              health · options · vrp · regime · series · yahoo · yieldCurve
│   ├── fetchers/            optionsChain (options client contract) · cboeOptions · deribit · cboe(Index/Vx) · fred · yahoo · eris · iceCds · jpxJgbVix · mofJgb · cftcCot · capeShiller · cnnFearGreed
│   ├── analytics/           vrp · termStructure · regime · rateCurves · sec6kText · tradingCalendar (all pure)
│   ├── storage/             bun:sqlite schema, migrations, repository
│   └── jobs/                daily orchestrator + optionsSnapshot / vxTermStructure / cryptoDaily / erisSnapshot / iceCdsSnapshot
└── web/
    ├── App.tsx              shell only (vertical perspectives × horizontal tabs, keep-alive)
    ├── perspectives.tsx     assembles the rail from pages/* (order only)
    ├── components/          Header · TabBar · StatusLight · InfoTip · DatePickerWithPresets · ui/ (shadcn)
    ├── hooks/               interval · theme · route / useHashRoute (URL hash ↔ tab) · usePerspectiveNavigation · useBackGuard
    ├── lib/                 generic helpers (http fetcher + SWR opts · utils)
    ├── chart/               chart engine + chart-side pure compute, data-source-agnostic:
    │                        core (types / aggregate / dates), indicators + indicatorDefs (EMA / Bollinger / MACD / RSI) ·
    │                        palette · analysis · drawings (hit-testing) + primitives/ (lightweight-charts plugins: axis decor,
    │                        band fill, day bands, drawings)
    ├── views/               business views reused across perspectives
    │   ├── regime/          /api/regime data hook; REGIME_DOCS (ChartDoc per tab) from pages/*/docs
    │   ├── curve/           yield-curve snapshot panel (YieldCurve* + yieldCurve hooks); tenor history is a ChartDoc (pages/curveHistory)
    │   └── chartDoc/        ChartDoc format + series registry (shared by the editor and fixed panels)
    └── pages/               one dir per perspective (= route): index (its tabs) + docs (its ChartDocs)
        │                    + components only that perspective uses
        ├── tabs.tsx         tab factories (asset/regime/curve) + TabDef / Perspective types
        ├── rates/           … + PolicyPathPanel
        ├── featured/        attack-defense (XLP/QQQ ZigZag, computed server-side) + concentration ChartDocs
        ├── editor/          chart editor (free-form composer)
        ├── custom/          user-built perspectives / tabs (a column of charts, stored in localStorage)
        ├── health/          data-health page (per-series late / stale / flat-filled check)
        └── options · credit · liquidity · sentiment · macro · oil · btc · japan · inflation · valuation
```

Each tab is a **ChartDoc** (JSON) drawn by the read-only `DocChart` — the same renderer as the chart editor.
"Add an indicator/tab/underlying" = add one entry to its domain source-of-truth
(`pages/<perspective>/docs` / `pages/<perspective>/index` / `MARKET_CATALOG`), nothing else moves.

## Perspectives

**期权 (Options)** — horizontal tabs per underlying; each shows spot candles + 25Δ call/put
IV + skew, plus implied-vs-realized + VRP where a free vol index exists:

| Tab | Underlying | Source | VRP (implied / realized) |
|---|---|---|---|
| SPY | `SPY`  | Cboe VIX Decomposition (SPX 30-day 25Δ) | VIX / SPX |
| QQQ | `QQQ`  | CBOE delayed quotes | VXN / NDX |
| VIX | `.VIX` | CBOE delayed quotes (post-close snapshot) | — |
| TLT | `TLT`  | CBOE delayed quotes | VXTLT / TLT |
| GLD | `GLD`  | CBOE delayed quotes | GVZ / GLD |
| USO | `USO`  | CBOE delayed quotes | OVX / USO |
| SMH | `SMH`  | — (no chain: 25Δ wings quoted ~40% wide) | VXSMH / SMH, plus VXSMH − VXN (semis decoupling from Nasdaq) |
| BTC (tab sits under the **BTC** rail, not 期权) | `BTC`  | Deribit | DVOL / BTC |
| IBIT (also under the **BTC** rail) | `IBIT` | CBOE delayed quotes | BITVX / IBIT |

### Indicators

Indicators are ChartDoc layers: a layer with `indicator: { id, periods? }` draws that indicator computed
from its own `series` (any registry series, not just spot), like a TradingView indicator instance —
the JSON stores only the id and parameters, never the code or the computed values.
Built-ins live in `web/chart/indicatorDefs.ts`: an EMA ribbon (5/20/50/144/169/200; when every line on the chart is 24/7 like BTC and the periods are left at the default, a 365 year line is added, drawn on daily only),
Bollinger bands (20, 2σ/3σ, 2σ channel shaded), MACD (12,26,9) and RSI (6/12/24). Overlays default to the
source pane and axis, oscillators open a new pane; afterwards they move like any layer. In the chart editor
a layer's ⚙ → 指标 adds one; ⚙ → 数据 edits EMA / RSI periods. Every options tab carries the EMA ribbon
and Bollinger bands on the spot candles, hidden by default (click them in the legend).

Formulas follow TradingView / moomoo conventions (EMA seeded with an SMA, Bollinger on the
population σ, Wilder-smoothed RSI, MACD histogram ×2 as moomoo shows it) and were checked
digit-for-digit against moomoo for a sample day. Long EMAs use the full listing-date history,
so they are the converged values — moomoo's app only seeds from the ~460 bars it has loaded,
so its EMA144+ readings drift with how far you have scrolled.

**Regime perspectives** — indicator panes (`/api/regime`, fetch-on-demand + cached) and
curve/history panels (`/api/yield-curve`). Each perspective is one rail entry; some carry
several horizontal tabs:

| Perspective | Tabs / panes | Source |
|---|---|---|
| 信用 Credit | 利差走势 (HY OAS + CDX HY / IG index CDS) · 评级走势 (CCC vs B / BB / BBB OAS history) · 评级利差 · 期限结构 · 杠杆 (US margin debt YoY + Japan margin-buying balance YoY) · 金融条件 (Chicago Fed NFCI) | FRED / ICE / DTCC / FINRA / JPX |
| 流动性 Liquidity | 水位 — NY Fed monthly purchase plans (reserve management vs reinvestment, step line) · Fed securities holdings (notes/bonds + MBS vs total incl. bills) · net liquidity (WALCL−TGA−RRP, weekly, sampled on Wednesdays) · bank reserves (WRBWFRBL) · daily TGA (DTS) · reverse repo · repo usage (RPONTTLD, all collateral) · repo stress (IORB−SOFR) · 边际 — one-line verdict from two layers: background (Fed QE / hold / QT from H.4.1 holdings; ample / scarce water from QE + RRP buffer) and margin, judged every Wednesday (P temperature: 1Y yield 20-day change + 10Y−1Y; G distribution: repo usage on non-special days + SOFR−IORB vs its own median, ignored when water is ample), gauges to each threshold, history bands vs BTC; a state description, not a trading signal (spec: `docs/liquidity-marginal-panel-handoff.md`) | FRED / Treasury DTS / NY Fed |
| 情绪 Sentiment | 波动率 (VIX · VXN · VIXEQ · VX1−VX3 / VIX−VIX3M term · VIX6M · SKEW · CFTC VIX futures positioning) · 情绪 (Fear&Greed · COR1M / COR3M · RXM/SPX risk-reversal · Cboe put/call ratios) · Gamma (Squeezemetrics dealer gamma exposure GEX vs S&P 500) | CBOE / CNN / Squeezemetrics |
| 踩踏监控 Stampede | single view copied from the source dashboard: header with five per-dimension scores (no composite, missing inputs noted) and the auto-judged stage (rule-based on VIX · VIX/VIX3M · VVIX · SKEW · VIXEQ/VIX) → scenario buttons (live first, then the source's four stage templates re-scored on the same rules, with a "template, not live data" banner) → four stage cards with cliff / escalation lamps → three small cards (VIX term structure, P/C vs red lines, GEX percentile gauge) → five dimension cards (value · warning-line tag · rolling 5Y percentile bar) → risk / pause checklists; S&P 500 history with stage-3 shading plus the composite stress score (expanded by default, collapsible). Rules and history stats live in ⓘ. A state backdrop, not a timing signal (spec: `docs/options-structure-panel-handoff.md` §11) | CBOE / Cboe P/C (DB) / Squeezemetrics / Yahoo |
| 宏观 Macro | 美元 (DXY) · ISM 景气 (PMI + Prices, plus New Orders / Inventories / Employment sub-indexes) · 就业 (Chicago Fed CFLMI: separation rate, outflow rate, flow-consistent unemployment vs BLS U-3; weekly initial / continuing jobless claims) · GDP (real GDP q/q annualized, quarterly bars; core capital goods orders / shipments) | FRED / ISM / Chicago Fed |
| 能源 Energy | 油市结构 (Strait of Hormuz daily transits · Brent−WTI · diesel/gasoline/3-2-1 crack) · 炼厂·库存 (开工率 + 馏分油收率 + 加工量/产量同比 + 表观需求同比 + 库存与出口的**季节 z**，判紧张来自需求还是供应) · 泵价·加价 (retail diesel/gasoline vs wholesale) | Yahoo / EIA / IMF PortWatch |
| 利率 Rates | 收益曲线 · 期限走势 (+ 10Y−1Y / 30Y−10Y spread panes) · SOFR OIS · OIS 走势 · 加息定价 / 定价走势 (OIS-implied hikes + Kansas City Fed policy-rate skew) · 利率波动率 (MOVE) · 实际收益率 (TIPS 曲线) · 实际走势 · 长端分解 (5y5y 通胀远期 + 期限溢价(Kim-Wright vs NY Fed ACM 两模型并排) + A vs L 缺口(KW 预期短端 vs HLW r*+5y5y) + HLW r*) | FRED / Eris / NY Fed / Kansas City Fed / Yahoo |
| 日本 Japan | 日元 (USD-JPY + 1-month realized vol + 1-month ATM implied vol backed out from DTCC FX option trades + 美日 2Y 利差 + CFTC 持仓) · 资金流 (MOF weekly cross-border securities flows, 52-week sums) · JGB 收益曲线 · 期限走势 · 加息定价 (JPY OIS 1M–10Y, accumulating since 2026-12-29; 1Y / 10Y history back to 2024-12 from DTCC trade medians) · 银行 (deposit/loan pass-through + MUFG) · 通胀 (CGPI + core-core CPI · Tankan firms' 1y/5y inflation expectations) · 日债波动率 (JGB VIX) · 景气 (Cabinet Office leading / coincident CI) · 产出缺口 (需給ギャップ + 潜在成長率及四项贡献度) · 长端分解 (期限溢价 + 预期短端 + 自然利率 r\* 及 95% 区间，**r\* 是实际口径、与名义两条分格**) · 实际利率 (daily 10Y real yield backed out of JSDA inflation-indexed JGB prices + matched nominal + BEI, history from Japan Bond Trading BB since 2024-04) | Yahoo / DTCC / CFTC / MOF / JPX / JSCC / BOJ / e-Stat / Cabinet Office / Nakajima / JSDA / JBTS |
| AI (dashboard file `data/dashboard.json`, not in code) | 产业 (AI buyers' aggregate ROIC / marginal ROIC vs WACC + margin × turnover split, NVDA quarterly revenue YoY + gross margin, MU revenue + gross margin) · 算力价格 (H100 GPU 租赁成交价) · AI CDS (AI 巨头 + Oracle + CoreWeave + SoftBank 单名 CDS，bp；ICE 结算价，之前约 2 年与软银由 DTCC 成交补). Other AI-chain fundamentals stay in the DB for ad-hoc queries | Ornn / ICE / DTCC / SEC / Yahoo / Damodaran / FRED |
| 通胀 Inflation | 通胀预期 (BEI) · 通胀走势 (+ 1Y / 2Y zero-coupon inflation swaps) · 通胀来源 (RBOB YoY 等) | US Treasury (BEI) / FRED / DTCC / Yahoo |
| 估值 Valuation | Shiller CAPE regime + daily CAPE (from 2006-12, S&P 500 close × monthly CAPE ÷ monthly average price) · excess CAPE yield ECY (100/CAPE − 10Y TIPS real yield, daily, from 2018) · ERP tab: forward 12-month earnings yield minus 10Y nominal / TIPS yield (from 1990 / 2003), Damodaran implied ERP, forward P/E | Shiller / Yahoo / US Treasury / Federal Reserve FSR (LSEG) / FactSet / Damodaran |
| BTC | 市场 (spot candles + Coinbase spot daily volume + 1Y rolling Sharpe + CoinMarketCap crypto Fear & Greed) · 链上 (±5% realized supply density · AVIV = price ÷ True Market Mean) · 周期 (research-only tranche position: buy 1/3 on deep AVIV, 2/3 on supply density + liquidity turn, full on trend confirmation; exit on liquidity red or 100-day MA break) · 期权 · IBIT | Bitstamp / Coinbase / CoinMarketCap / BRK / Deribit / CBOE |
| 特色指标 Featured | 攻防 — XLP/QQQ offense-defense via ZigZag, with QQQ candles + XLP close above (QQQ down / XLP up = rotation, both down = broad sell-off) · 集中度 — S&P 500 ÷ S&P 500 Equal Weight (`^GSPC` / `^SPXEW`, realized cap concentration; read direction, not level — structural uptrend since 2023) paired with VIXEQ / VIX (implied concentration / dispersion, ≈ 1/√avg correlation, with percentile bands) | Yahoo / CBOE |

Series with a trailing distribution carry P5/P95 bands + a current-percentile badge, and
shade extreme periods red (risk end) / green (opportunity end) per each series' direction.

Below the data perspectives the rail has two tools — **图表编辑** (free-form chart editor; every fixed tab can be
opened into it from its bottom-right corner) and **数据健康** (per-series freshness) — followed by any
**user-built perspectives / tabs** (create, rename, delete in the UI; each tab is a column of charts edited full-screen,
kept in the browser's localStorage). The current perspective / tab lives in the URL hash (`#/<perspective>/<tab>`),
so a reload stays put and links can be bookmarked.

## License

[MIT](LICENSE)
