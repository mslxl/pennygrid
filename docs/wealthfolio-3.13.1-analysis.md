# Wealthfolio 3.13.1 Full Analysis Report: Features, UI, and Charts

> Target repository: https://github.com/wealthfolio/wealthfolio
> Analyzed commit: `348ab5dc85da45c5ffb4e8800749d67bb0bdf0c7` (2026-11-20, version 3.13.1, AGPL-3.0)
> Evidence sources: read-only clone at `/tmp/wealthfolio-src` (`README.md`, `ROADMAP.md`, `docs/**`, `apps/frontend/src/**`, `packages/**`, `crates/**`, `apps/server/src/**`, `apps/tauri/src/**`, `e2e/**`)
> Method: purely static source-code and documentation analysis. Anything that cannot be confirmed from the source is marked **unverified**; when a design document conflicts with the code, both are listed along with which side the document itself marks as "superseded".

---

## 1. Overview

### 1.1 Product positioning

"An open-source, private portfolio tracker — investments, net worth, spending, and simulation. Local-first: your data stays on your device." (`README.md:12-13`)

| Item | Value | Evidence |
|---|---|---|
| Version | 3.13.1 (consistent in three places) | `package.json:4`, `Cargo.toml:10`, `apps/tauri/tauri.conf.json:44` |
| License | AGPL-3.0; brand assets additionally governed by `TRADEMARKS.md` | `LICENSE:1`, `Cargo.toml:12` |
| Deployment forms | Desktop (macOS/Windows/Linux), iOS, Android, Docker/self-hosted Web | `README.md:22-30` |
| Runtime | Two hosts + one core: Tauri and Axum share the `crates/core` coordinator → `crates/portfolio-engine` pure core → SQLite | `docs/architecture/portfolio-engine.md:31-40` |
| Frontend code size | `apps/frontend/src` + `packages/ui/src` production code ~289k lines (656 test files excluded) | `wc -l` counts |
| Rust code size | ~437k lines (excluding `tests/` directories) | `wc -l` counts |
| Database migrations | 59 | `crates/storage-sqlite/migrations/` |
| HTTP routes | 292 `.route(` registrations, 36 API modules | `apps/server/src/api/*.rs` |
| Tauri commands | 379 `#[tauri::command]` | `apps/tauri/src/**` |

### 1.2 Tech stack

| Layer | Choice | Evidence |
|---|---|---|
| UI framework | React 19.3 + React Router 7.18 + TypeScript 6 | `apps/frontend/package.json:82,87,117` |
| Styling | Tailwind CSS v4 (CSS-first, no `tailwind.config.js`) + shadcn/ui structure + **Base UI** primitives | `packages/ui/styles.css:1`, `packages/ui/src/components/ui/dialog.tsx:3` |
| Charts | **Recharts 3.10.1** (the only chart library; no d3/nivo/visx/echarts) | `apps/frontend/package.json:89`, `pnpm-lock.yaml` |
| Tables | TanStack Table 8.21 + TanStack Virtual 3.14 | `apps/frontend/package.json:57,58` |
| Data layer | TanStack Query 5.106 + adapters (Tauri IPC / REST) switched at compile time | `docs/architecture/adapters.md:44-60` |
| Forms | react-hook-form 7.91 + Zod 4.6 | `apps/frontend/package.json:86,93` |
| Animation | `motion` 14 (`motion/react`) + tw-animate-css | `package.json:79` |
| Desktop/mobile | Tauri 2.12 | `apps/frontend/package.json:59` |
| Backend | Rust + Axum (Web) + Diesel 2.2 + the SQLCipher build of SQLite | `Cargo.toml:47-53` |
| Number formatting | `@number-flow/react` (animated numbers) + an `Intl` wrapper | `package.json:47`, `packages/ui/src/lib/formatting.ts` |
| Icons | Lucide (primary) + Phosphor (supplementary) | `packages/ui/src/components/ui/icons.tsx:206` |

### 1.3 Rust workspace (13 crates)

| Crate | Responsibility | Evidence |
|---|---|---|
| `wealthfolio-core` | Domain entities, services, traits; owns the portfolio coordinator (planning, loading facts, persistence, notifications) | `crates/core/src/lib.rs:1-33` |
| `wealthfolio-portfolio-engine` | Pure deterministic calculation core: `normalize → compile → resolve_surfaces → project → value → measure`, with no I/O, clock, locks, or async | `docs/architecture/portfolio-engine.md:18-40` |
| `wealthfolio-storage-sqlite` | The only crate that uses Diesel; migrations, connection pool/write actor, repository implementations | `crates/storage-sqlite/src/lib.rs:1-14` |
| `wealthfolio-spending` | Optional spending module: categories, rules, events, budgets, analytics; controlled by an `app_settings` toggle | `crates/spending/src/lib.rs:1-16` |
| `wealthfolio-ai` | AI assistant orchestration (rig-core), provider clients, conversation persistence, `import_csv` tool | `crates/ai/src/lib.rs:1-40` |
| `wealthfolio-agent-tools` | Runtime-agnostic agent tool system shared by the in-app assistant and MCP; tool boundaries enforce scopes | `crates/agent-tools/src/lib.rs:1-12` |
| `wealthfolio-mcp` | MCP protocol layer (Streamable HTTP), PATs, audit hooks | `crates/wealthfolio-mcp/src/lib.rs:1-8` |
| `wealthfolio-connect` | Broker sync client, token lifecycle, post-login onboarding | `crates/connect/src/lib.rs:1-8` |
| `wealthfolio-device-sync` | E2EE device sync and encrypted cloud backup (X25519 + HKDF + XChaCha20-Poly1305) | `crates/device-sync/src/crypto.rs:1-8` |
| `wealthfolio-http` | Shared HTTP client and a unified Mozilla root-certificate policy | `crates/http/src/lib.rs:1-5` |
| `wealthfolio-market-data` | Market-data provider integrations, registry, symbol resolution, circuit breaker, rate limiting | `docs/architecture/market-data-quotes.md:51-78` |
| `wealthfolio-app` (`apps/tauri`) | Desktop and mobile host: commands, IPC, menus, updater, key store, profile lifecycle | `apps/tauri/Cargo.toml` |
| `wealthfolio-server` (`apps/server`) | Axum REST service: `/api/v1/*`, `/mcp`, OIDC, per-profile runtimes | `apps/server/src/api.rs:183-290` |

---

## 2. Feature landscape

### 2.1 Routes and pages

The main route table is in `apps/frontend/src/app-screen-routes.tsx:92-152`, with the shell in `routes.tsx`. Together the two files contain 50 `<Route>` entries, including 21 settings subpages, redirect stubs, and dynamic addon routes.

| Route | Component | Purpose |
|---|---|---|
| `/`, `/dashboard` | `PortfolioPage` | Dashboard: three tabs, Investments / Net worth / Spending |
| `/insights` | `PortfolioInsightsPage` | Four tabs: Overview / Performance / Income (+ Spending) |
| `/holdings` | `HoldingsPage` | Three tabs: Investments / Assets / Liabilities |
| `/holdings/:assetId` | `AssetProfilePage` | Asset details: Overview + History, lots table, market-data history |
| `/activities` | `ActivityPage` | Activity list: Investments / Spending, table / editable grid |
| `/activities/add` | `ActivityPage` (`initialAction`) | Entry point for transferring into holdings |
| `/activities/manage` | `ActivityManagerPage` | Create/edit a single activity by type |
| `/activities/transfers` | `TransferReviewPage` | Transfer pair review (internal/external) |
| `/import` | `ActivityImportPage` | CSV import wizard (activities + holdings snapshot) |
| `/accounts/:id` | `AccountPage` | Account details: holdings/activities/snapshots + performance |
| `/income`, `/performance`, `/allocation-targets`, `/spending/insights` | Redirect | Legacy deep links → `/insights?tab=...` |
| `/health` | `HealthPage` | Data health center (issue classification + fix entry points) |
| `/assistant` | `AiAssistantPage` | AI chat |
| `/connect` | `ConnectPage` | Broker sync, devices, subscription, cloud backup |
| `/goals`, `/goals/new`, `/goals/:goalId`, `/goals/:goalId/guide` | Goals series | Goal list / new / details (Overview + Risk Lab) / retirement guide |
| `/spending/transactions/new` | `SpendingActivityPage` | Cash/transfer entry panel |
| `/spending/budget` | `SpendingBudgetPage` | Monthly budget editor |
| Dynamic addon routes | `AddonIframeRoute` | iframe sandbox page per installed addon |
| `/settings/*` | `SettingsLayout` | 21 subpages (see §2.15) |
| `/onboarding`, `/auth/callback` | Standalone layout | First-run onboarding / Connect OAuth callback |
| `*` | `NotFoundPage` | Fallback |

### 2.2 Accounts

- **Four account types**: `SECURITIES`, `CASH`, `CREDIT_CARD`, `CRYPTOCURRENCY` (`crates/core/src/accounts/accounts_constants.rs:9-14`; frontend mirror `lib/constants.ts:48-53`).
- **Capability matrix**: `AccountPurpose { Spending, Performance, Holdings, Income, GoalFunding, ContributionLimits, NetWorth }` declared item by item (`accounts_constants.rs:18-84`). Credit cards support only spending, net worth, and liabilities, and explicitly do not support performance/holdings/income/goal funding (tests at `:158-198`).
- **Two tracking modes**: `TrackingMode { Transactions, Holdings, NotSet }` (`accounts_model.rs:14`) — per-transaction vs manual holdings snapshot.
- **Cost basis methods**: each account can choose FIFO / WAC(WAVG) / LIFO / HIFO (`accounts_model.rs:27-37`); `CanadaAcb`, `PoolingScope::Portfolio`, and specific lot selection are explicitly rejected by `ensure_supported_for_calculation` (`:206-229`), consistent with the roadmap's "not shipped".
- **Loans/mortgages are not an account type** but a `LIABILITY` asset (`assets_model.rs:29-40`), with a dedicated amortization engine in `crates/core/src/assets/loan.rs` (equal principal and interest, monthly payment or 14-day cadence, term changes, extra payments, confirmed balances; excludes escrow, insurance, penalties, and revolving credit, see `docs/architecture/loans.md:10-22`).
- **Alternative asset kinds**: `PROPERTY`, `VEHICLE`, `COLLECTIBLE`, `PRECIOUS_METAL`, `PRIVATE_EQUITY`, `LIABILITY`, `OTHER` (`constants.ts:180-198`).
- **Account detail page**: header info, metric cards, holdings, snapshot history, cash balance dialog, performance grid, contribution limit card, value chart (`pages/account/account-page.tsx`).

### 2.3 Activities

- **14 canonical types** (a closed set): BUY, SELL, SPLIT, DEPOSIT, WITHDRAWAL, TRANSFER_IN, TRANSFER_OUT, DIVIDEND, INTEREST, CREDIT, FEE, TAX, ADJUSTMENT, UNKNOWN. For the cash/holdings/cost basis/net contribution impact of each, see `docs/activities/activity-types.md:45-63`.
- **14 subtypes**: DRIP, STAKING_REWARD, DIVIDEND_IN_KIND, BONUS, REBATE, REFUND, REIMBURSEMENT, OPTION_EXPIRY, RETURN_OF_CAPITAL, NOTIONAL_DISTRIBUTION, CONVERSION_OUT/IN, POSITION_OPEN/CLOSE (`activities_constants.rs:205-260`). DRIP/staking/in-kind dividends compile into two legs, "income + buy"; conversions are two ADJUSTMENTs sharing a `sourceGroupId`.
- **The "final cash" contract since 3.8**: `amount` is the final cash amount including fees and taxes; it is not derived or deducted a second time at runtime (`activity-types.md:19-40`).
- **Status**: `POSTED | PENDING | DRAFT | VOID`, only POSTED participates in calculations (`:302-311`); `needs_review` is orthogonal to status.
- **Type override**: `activity_type_override` corrects the classification while preserving the original value (`:313-324`).
- **Entry UI**: `activity-form.tsx` + per-type renderers + mobile form + type selector (including the synthetic `TRANSFER` and `CONVERSION`).
- **Bulk editing**: an inline editing grid in `activity-data-grid/`, with row selection, dirty state, save all, column visibility toggle (15 columns), and selecting two rows to link/unlink a transfer.
- **Transfer review**: `TransferReviewPage` scans unlinked transfers, pairs them in ledger order, and can convert to an internal transfer, mark external, or link a pair.
- **Recalculate on change**: 11 kinds of `DomainEvent` (price history, activity changes, splits, holdings snapshots, accounts, asset creation/update, classification changes, asset merges, tracking-mode changes, device-sync pull completion) drive recalculation; the Web side exposes `/api/v1/events/stream` over SSE, and the server debounces for 1 second before triggering portfolio recalculation, asset enrichment, and broker sync (`crates/core/src/events/domain_event.rs:15-90`, `apps/server/src/domain_events/mod.rs:1-12`, `api/portfolio.rs:90`).

### 2.4 CSV import

- **Five-step wizard**: `upload → mapping → assets → review → import` (`pages/activity/import/activity-import-page.tsx:338-344`).
- **15 mappable fields**: date, account, activityType, symbol, isin, quantity, unitPrice, amount, currency, fee, tax, comment, fxRate, subtype, instrumentType (`constants.ts:234-250`); the required set is date/activityType/symbol/quantity/unitPrice, narrowed to date/activityType/amount in the credit-card case (`utils/activity-import-profile.ts:119-131`).
- **Date formats**: auto-detection + YYYY-MM-DD / DD/MM/YYYY / MM/DD/YYYY / DD.MM.YYYY / DD-MM-YYYY.
- **Helper capabilities**: number-format detection, activity-type mapping, ISIN→asset fallback, account matching, idempotent deduplication, row-by-row validation, and inline fix/skip.
- **Import templates**: `ImportTemplateData { scope, kind, fieldMappings, activityMappings, symbolMappings, accountMappings, symbolMappingMeta }`, able to save and reuse column mappings, activity-type mappings, account mappings, and symbol overrides (overrides include exchangeMic, quoteCcy, instrumentType, quoteMode, providerId, providerSymbol) (`lib/types.ts:550-570`, `adapters/shared/activities.ts:367-390`). The mapping step has `template-picker.tsx`, and each account also remembers the last `getAccountImportMapping`.
- **Server side**: `crates/core/src/activities/csv_parser.rs`; endpoints `activities/import/{parse,assets/preview,check,import}`.
- **There is also an AI path**: see §2.11.

### 2.5 Holdings, assets, and market data

- **Holdings model**: `HoldingType { Cash, Security, AlternativeAsset }`; `Holding` contains `is_closed`, `instrument`, `asset_kind`, `quantity`, `market_value`, `cost_basis`, `unrealized_gain(_pct)`, `realized_gain(_pct)` (`holdings_model.rs:16-159`).
- **Asset model**: `AssetKind`, `InstrumentType { Equity, Crypto, Fx, Option, Metal, Bond }`, `QuoteMode { Market, Manual }` (`assets_model.rs:29-64`).
- **Asset detail page**: editable ticker avatar/logo, details card, edit panel, history chart with activity markers, lots table, quote-history grid (toolbar + provider history reset + refresh-quote confirmation), linked-liability card, account holdings/snapshots, Overview + History tabs.
- **Securities management**: `/settings/securities` list + new security + bulk refresh/update market data + mobile table.
- **Asset logos**: the repo ships 3528 ticker logos (including a crypto subdirectory); custom logos can be uploaded per asset (drag and drop, normalization, size/format error feedback), stored in the `asset_logos` table and synced across devices; the custom logo index is fed to the synchronously rendered `TickerAvatar` via `AssetLogoRegistrySync` (`public/ticker-logos/`, `migrations/2026-09-02-000001_asset_logos/up.sql`, `components/asset-logo/*`, `lib/normalize-logo-image.ts`).
- **Classification editing**: asset classifications have single-select/multi-select edit panels and a classification Sheet; spending/income categories use a tree editor (`components/classification/*`, `pages/settings/taxonomies/`).
- **Options are first-class assets**: `OptionSpec { underlying_asset_id, expiration, right(CALL/PUT), strike, multiplier, occ_symbol }` (`assets_model.rs:147-154`); OCC symbol parsing and formatting live in `lib/occ-symbol.ts`; the contract multiplier defaults to 100, mini options 10, and can be overridden via `metadata.contractMultiplier`; the `OPTION_EXPIRY` subtype posts only to the contract, and the health check lists rows where "the expiration date is attached to the underlying rather than the contract" and offers a migration action (`health/checks/option_expiry.rs:1-30`); `ShortabilityPolicy` allows negative option lots, while stocks require an explicit short intent (`snapshot/shortability_policy.rs`).
- **Bonds**: `BondSpec { treasury_type, maturity_date, coupon_rate, face_value, coupon_frequency, isin }`; coupon frequency ANNUAL/SEMI_ANNUAL/QUARTERLY/ZERO; `US_TREASURY_CALC` prices from the Treasury yield curve; bond quotes are stored in face-value fractions, and percentage quotes require an explicit `contractMultiplier` (`assets_model.rs:159-237`, `pages/asset/asset-bond-spec.ts`).
- **Exchange catalog**: a full ISO 10383 MIC snapshot + provider routing rules in `exchanges.json`; the asset form has a MIC field; missing routing only blocks automatic requests and never guesses an exchange (`docs/architecture/exchange-catalog.md`).
- **Splits**: a SPLIT's `amount` is the ratio; multiple rows on the same day count as one split, with the most authoritative row winning; a split recorded in any account applies to all accounts holding that asset, and historical snapshots are recalculated according to subsequent splits (`docs/architecture/portfolio-engine-rules.md:41-60`).
- **Income**: DIVIDEND / INTEREST increase cash without changing holdings; subtypes can compile into "income + buy". The income page has ALL/YTD/LAST_YEAR, year-over-year, a cumulative income chart, monthly average, source pie chart, currency pie chart, and an unconverted-currency notice.
- **Negative cash audit**: the account page finds the first valuation point that goes negative, locates the activity that "crosses zero", and via `CashAuditCallout` lists that day's ledger entries in an activity-date panel, marking whether they already explain the negative value (`pages/account/cash-audit.ts`, `activity/components/activity-date-list.tsx:398`).
- **Manual snapshots and cash balances**: `HoldingsEditMode` can enter/edit holdings by date and multi-currency cash balances; the account page has a snapshots tab; cash balances also have a per-currency edit dialog (`pages/holdings/components/holdings-edit-mode.tsx`, `pages/account/account-snapshot-history.tsx`, `cash-balance-dialog.tsx`).

### 2.6 Performance

- **Return methods**: `ReturnMethod { TimeWeighted, ValueReturn, SymbolPriceBased, NotApplicable }`; `PerformanceReturns { twr, annualized_twr, irr, annualized_irr, value_return, annualized_value_return }`, with the engine additionally adding `volatility` and `max_drawdown` (`crates/portfolio-engine/src/model/performance.rs:53-103`).
- **Semantics**: TWR chains daily valuations, distinguishing fatal/benign/pre-chain days; IRR uses bisection and annualizes; IRR is rejected in cases such as "symbol only", "holdings only", "fewer than 2 points", "unknown/insufficient flows", "no sign change", "solver does not converge", "mixed transactions+holdings", with a reason given (`performance.rs:320-358`).
- **Benchmarks**: presets for US stocks (S&P 500, Nasdaq 100, Russell 2000, Dow) and Europe (FTSE 100, EURO STOXX 50, DAX, CAC 40, IBEX 35, AEX, OMX), and any ticker is searchable (`components/benchmark-symbol-selector.tsx:18-45`).
- **Periods**: `1D 1W 1M 3M 6M YTD 1Y 5Y ALL` + a custom range on the performance page.
- **Note**: `docs/features/performance-semantics-design.md` is marked **superseded (2026-09-02)** by its own banner; the calculation pipeline switched to `crates/portfolio-engine` + `crates/core/src/portfolio/coordinator/`; the document is still readable as a problem statement.

### 2.7 Insights

`pages/insights/portfolio-insights.tsx:70-125` organizes four views with `SwipablePage`:

- **Overview**: a drag-and-resize 15-widget grid (see §2.8), with an account range selector and a "Custom" entry.
- **Performance**: metric selector, comparison series, exclusion notice, empty state.
- **Income**: income overview and charts.
- **Spending**: appears only when the spending module is enabled.

### 2.8 Dashboard and the custom grid

- **The Dashboard is a fixed layout**, not a grid: balance header (privacy toggle + health indicator), period gain/loss, value/net contribution history chart, and two columns `AccountsSummary` + `TopHoldings` + `SavingGoals` (`pages/dashboard/dashboard-content.tsx:196-440`). For the period-span heuristics, see `:46-80`.
- **The customizable grid is in Insights → Overview**: `react-grid-layout` 2.3.0, breakpoints 1100/700/0, columns 12/6/2, row height 1, drag handle `.insights-drag-handle`, east resize, hide-widget panel, reset (`insights-dashboard.tsx:42-60,359-505`).
- **15 widget IDs**: `value, cash, invested, bookCost, pnl, accounts, classes, regions, sectors, composition, targets, breakdown, movers, concentration, holdings` (`insights-layout.ts:3-20`), 5 of which are summary widgets sharing the first row (`:29-35`).
- **Persistence**: the layout is stored in settings' `insights_overview_layout`, version 7, with v6/previous/legacy migrations (`crates/core/src/settings/settings_model.rs:58-60`; `insights-layout.ts:23-40`).

### 2.9 Net worth

- **Location**: the `net-worth` tab of the Dashboard, not a standalone route (`pages/dashboard/portfolio-page.tsx:157`).
- **Model**: `NetWorthHistoryPoint` contains `portfolio_value`, `alternative_assets_value`, `total_liabilities`, `total_assets`, `net_worth`, `net_contribution`, a `breakdown` by category/liability id, `value_status`, and `missing_fx` (`net_worth_model.rs:15-65`); `net_worth = assets.total - liabilities.total` (`net_worth_service.rs:925-947`).
- **UI**: main chart, assets/liabilities/net worth breakdown table (with New markers), category detail drawer (with trend chart), Momentum card (equal to a comparison with the previous equal-length window), Velocity card (trailing-year multiple), composition bar, Needs attention list (missing FX rates, stale valuations, unlinked liabilities/property).

### 2.10 Goals and planning

- **Types**: `retirement | education | wedding | home | car | custom_save_up` (`lib/types.ts:1098`).
- **Pages**: list (Saved/Target/Overall/On-track summary + card grid + archive collapse), new, details (overview / risk-lab tabs), country-aware retirement guide (`/goals/:goalId/guide`, country inferred from the time zone).
- **Save-up planning**: monthly gap/buffer, projection vs target, milestones (25/50/75/100%).
- **Retirement/FIRE planning**: birth year-month, retirement age, time horizon, monthly contribution, retirement spending, retirement income (pension/part-time/annuity), return/fee/volatility/inflation/tax assumptions, account shares, projection chart, coverage chart, snapshot table.
- **Risk Lab**: stress scenarios "Base case", "Crash Year 1 (-30%)", "Crash Year 5 (-30%)", "Double Crash", "Lost Decade", "After-fee return", with a Monte Carlo fan chart, SORR scenario comparison, and sensitivity matrix.

### 2.11 AI assistant and MCP

- **Six AI providers** (`crates/ai/src/ai_providers.json`): Ollama (local, default `gemma4:e4b`), Groq, Google AI, Anthropic, OpenAI, OpenRouter. Each entry has connection fields, model capabilities (tools/thinking/vision), default and title models, documentation links, and tuning parameters.
- **Streaming chat**: desktop uses a Tauri IPC channel, Web uses NDJSON `POST /api/v1/ai/chat/stream`; `ChatService` has an LRU thread cache, background batched persistence (500ms or 10 items), and a tool registry (`docs/architecture/ai-assistant-architecture.md:38-100`).
- **UI**: thread list (pin/search), model/provider selection, thinking toggle, reasoning blocks, Markdown, attachments, pasted-CSV detection, and per-tool dedicated result cards (holdings, performance, valuation, allocation, bookkeeping, import, classification suggestions, spending summaries, etc.).
- **MCP / Agent Access**: on desktop it binds only to `127.0.0.1`; on Web it mounts at `/mcp`; 17 scopes, a 3-tier tool catalog (16 read / 5 draft suggestions / 5 MCP-only submit, plus groups for classification rules, import, transfer linking, quote import, activity updates, transaction classification, asset quotes, portfolio building, etc.; 85 tool constructors in total) (`crates/agent-tools/src/scope.rs:14-31`, `tools/mod.rs:194-380`).
- **Boundaries**: there is no `apps/cli`, and the stdio bridge is deferred; MCP explicitly does not support direct `--db`, raw SQL, key/addon/backup/updater/pairing tools, or mobile-local MCP (`docs/architecture/cli-mcp-agent-access.md:33-82`).

### 2.12 Wealthfolio Connect (optional subscription)

- **Open-source boundary**: the client is entirely in the repo (`crates/connect`, `crates/device-sync`); the cloud service is in the private repo `wealthfolio-cloud` (`docs/architecture/connect-transfers-and-cloud-backups.md:7-10`). Connect is enabled at build time only with `CONNECT_AUTH_URL` + `CONNECT_AUTH_PUBLISHABLE_KEY`.
- **Broker sync**: 30+ institutions, read-only; synced once at desktop startup, scheduled every 4 hours on the Web service (explicitly "not user-configurable, to prevent abuse"), plus manual sync; requires an active/trialing/past-due subscription and a non-basic plan.
- **Device sync E2EE**: a 32-byte root key, HKDF-SHA256 to derive the DEK, X25519 ECDH, XChaCha20-Poly1305 (24-byte nonce), pairing code/SAS; enrollment results are `Bootstrap`/`Pair`/`Ready`.
- **Cloud backup**: explicitly enabled per profile after saving the recovery code; about every 24 hours, including market data, manual prices, preferences, and addon data; gzip 3; the upload descriptor includes `x-amz-checksum-sha256` and is re-checked with HEAD on completion.
- **Sync results are visible**: the Connect page has an import runs list with statuses `RUNNING / APPLIED / NEEDS_REVIEW / FAILED / CANCELLED`, expandable to view failure reasons; there is also sync history (infinite scroll), subscription plan cards (monthly/yearly), and a "new accounts found" modal (`components/import-runs-list.tsx`, `sync-history.tsx`, `subscription-plans.tsx`, `new-accounts-found-modal.tsx`).

### 2.13 Addons

- **Model**: a TypeScript module + `AddonContext`; `manifest.json`'s `contributes.routes`/`links` let navigation render without starting addon code (`docs/addons/addons-overview.md:38-100`).
- **Permissions**: 20 categories, with risk levels and a "declared vs statically detected" comparison (`packages/addon-sdk/src/permissions.ts:57-256`); three-stage enforcement (static analysis, validation, runtime scope).
- **Store**: remote catalog `https://wealthfolio.app/api/addons`, with listing, download, update by id, and ratings.
- **Sandbox**: iframe sandbox, separate CSP (`default-src 'none'`, no `connect-src`, framing forbidden) (`apps/server/src/api.rs:90,126`).
- **SDK/tools**: `@wealthfolio/addon-sdk`, `@wealthfolio/addon-dev-tools` (`addon:create`).

### 2.14 Multiple portfolios, taxonomies, contribution limits

- **Portfolio** is just a named reporting scope over accounts, not an account group (`docs/features/allocations/portfolio-views-design.md:22-50`); `Portfolio { id, name, description, sort_order }` + `account_ids`.
- **9 system taxonomies**: `instrument_type`, `asset_classes`, `industries_gics`, `regions`, `risk_category`, `custom_groups`, `spending_categories`, `income_sources`, `savings_categories`; 4 of them are marked syncable because categories are user data.
- **Contribution limits**: `ContributionLimit { group_name, contribution_year, limit_amount, account_ids, start_date, end_date, is_recurring }`; the detail page shows the calculation, activities per account, and per-item exclusion toggles.

### 2.15 Settings pages (21 subpages)

Sidebar groups: Preferences / Finance / Data / Connections / Extensions / About (`pages/settings/settings-layout.tsx:19-146`).

| Page | Contents |
|---|---|
| General | Base currency, language + formatting region, FX rate management, database encryption, auto-update (desktop), default return metric (`twr \| irr \| valueReturn`) |
| Appearance | Light/dark/follow system, 8 themes, fonts (sans/serif/mono), text size, gain/loss colors, navigation style (sidebar/launch bar), macOS menu bar |
| Accounts / Portfolios | Add/edit/delete accounts and portfolios, archive, Connect linkage / portfolio membership |
| Contribution limits (+ details) | Limit list and projection year, per-account breakdown, activity exclusions |
| Spending (+ Categories/Events/Rules/Setup) | Module toggle and source accounts, three category trees (spending/income/savings), events and event types, rules, budget settings |
| Market data (+ Import) | Built-in provider enable/priority/API key/capabilities, provider catalog, custom providers, CSV price import |
| Securities | Asset list and bulk operations |
| Classifications | Asset taxonomy tree editing |
| Wealthfolio Connect | Connect configuration |
| AI providers | Key/URL/model/tuning per provider |
| AI agent access | MCP module + server info + PAT table + audit log (hidden on mobile) |
| Addons | Installed, store, updates, ratings, permissions dialog |
| About | Version and acknowledgements |

### 2.16 Spending module details

The first version covered spending only as six blocks — "transactions / categories / rules / budgets / events / insights" — which was not granular enough. The details are filled in below:

- **Seed data**: the migration `2026-05-25-000001_spending_module` writes 76 categories in one go — 52 spending (14 top-level groups: Housing, Groceries, Food & Dining, Transportation, Shopping, Entertainment, Health & Wellness, Bills & Utilities, Personal Care, Education, Travel, Gifts & Donations, Fees & Charges, Other Expenses, the rest are subcategories), 17 income sources (4 top-level), 7 savings categories; each has name/key/color/icon/sort_order, and key is used for i18n localization.
- **Event types**: 7 seed types (Travel, Holiday, Business, Education, Medical, Special Occasion, Other), each with a fixed slug and color; users can add their own types.
- **Activity splits**: `ActivitySplit { activity_id, taxonomy_id, category_id, amount, note, sort_order }` splits one transaction into multiple amounts by category; splits have a `SplitReviewState` temporary review state, and if finances or allocations change between preview and submit, the proposal is invalidated (`crates/spending/src/activity_splits/model.rs:1-40`).
- **Category exclusions**: `spending.excluded_category_ids` stores raw category ids; an activity is excluded as soon as it falls on that category or any of its descendants; insights, monthly reports, budgets, and event summaries all derive inclusion/exclusion from the same `split_spending_allocations`, ensuring totals, category breakdowns, and daily series stay consistent with each other (`category_exclusions.rs:1-12`).
- **Categorization rules**: `CategorizationRule { pattern, match_type(contains/starts_with/exact/regex), taxonomy_id, category_id, activity_type, amount_op(eq/gt/gte/lt/lte/between), amount_value(+value2), priority, is_global, account_id, preset_id/preset_rule_key/preset_version/preset_modified }`. Preset rules carry a version and a "modified" flag, and upgrades prompt "keep yours / adopt the new version"; rules are ordered by `priority DESC, created_at ASC, id ASC`, and can be re-run over already-classified data (`categorization_rules/model.rs:76-101`, migration index `:153-156`, `presets.rs`).
- **Budgets**: `BudgetGroup` (with `is_system`) + `BudgetGroupAssignment` + `BudgetTarget { period_key, target_type(category/group_buffer), taxonomy_id, category_id, group_id, amount }`; snapshot `BudgetSnapshot { state, computed }`, where computed contains `group_rows`, `ungrouped_rows`, `income_rows`, `totals`, `fx_as_of`, and `calculation_quality`; supports a rollover setting (`budget/model.rs:6-16,125-151,275-301`).
- **FX quality**: `CalculationQuality { missing_fx_transactions, missing_fx_currencies }` is returned with insights and budget snapshots, and the UI uses it to show "N transactions unconverted" (`fx.rs:60-75`).
- **Event tagging**: `ActivityEvent` is a 1:1 side table for activities and events, deliberately not placed in the core activities table, keeping the portfolio tables to generic fields only (`activity_events/mod.rs:1-10`).
- **Three-stage insights**: Where I am / What changed / When & where; periods `1W MTD LAST_MONTH 3M 6M YTD 1Y`, comparison modes `Prior / YearOverYear`, defaults MTD + Prior.
- **Four settings blocks**: Sources (module toggle + participating accounts + CSV import entry), Budgets, Taxonomy (three trees: categories/income/savings), Automation (rules).

### 2.17 Privacy and security

- **Profiles + App Lock**: each profile has an independent UUID, name, avatar, database, key namespace, and service context; the registry stores password/recovery/Connect bindings (`docs/architecture/multi-profile-and-app-lock.md`).
- **Optional database encryption**: SQLCipher; the native side stores a random 32-byte key in the OS credential store, and the server derives it from a master key via HKDF; `WF_DB_REQUIRE_ENCRYPTION` only decides the policy and does not convert existing files (`db encrypt` / `db decrypt` run offline).
- **Three backup concepts**: at-rest encryption, local database snapshots, password-protected portable export; restore preserves the target's encryption policy.
- **Device pairing**: one side shows a QR code and the other scans it with the camera (`@tauri-apps/plugin-barcode-scanner`), followed by SAS verification, waiting for the other side to confirm, and a result page; the recovery code has its own separate dialog, and the restore process has its own operation view (`features/devices-sync/components/pairing-flow/*`, `recovery-dialog.tsx`, `restore-operation-view.tsx`).
- **Credential storage**: a unified `SecretStore`, with native backends macOS Keychain / iOS Keychain / Android Keystore / Windows Credential Manager / Linux Secret Service and no plaintext fallback; the browser build uses a server-side encrypted vault.
- **Web auth**: Argon2id password hashing (`WF_AUTH_PASSWORD_HASH` filled with a PHC string like `$argon2id$v=19$...`) or optional OIDC SSO (Authorization Code + PKCE, RP-initiated logout, configurable private CA) (`apps/server/src/auth.rs:4-6,187-220`, `apps/server/src/oidc.rs`).
- **Other**: balance privacy toggle, per-profile-namespaced localStorage, HTML lockdown (disables right-click and copy/cut/select-all/print), strict CSP.

### 2.18 Market-data providers and sync

- **11 provider IDs**: `YAHOO`, `ALPHA_VANTAGE`, `MARKETDATA_APP`, `METAL_PRICE_API`, `FINNHUB`, `OPENFIGI`, `US_TREASURY_CALC`, `BOERSE_FRANKFURT`, `AMFI`, `MOEX`, `CUSTOM_SCRAPER` (`crates/core/src/quotes/constants.rs:28-40`); plus three data sources `MANUAL`, `CALCULATED`, `BROKER`.
- **Selection and fault tolerance**: capability filtering → circuit-breaker state (closed/open/half-open) → preferred provider → user priority → default, trying each in turn with symbol resolution, rate limiting, retry/fallback (`docs/architecture/market-data-quotes.md:150-200`).
- **Sync constants**: new symbols fetch 5 years (1825 days), stop 30 days after closing, 45-day buffer before the first activity, 7-day backfill safety margin, minimum lookback 5 days, gap-fill lookback 14 days, 5-day overlap to correct provider revisions, skip after 10 consecutive failures (`constants.rs:42-70`).

### 2.19 Health center

- **Six check categories**: `PriceStaleness`, `FxIntegrity`, `Classification`, `DataConsistency`, `AccountConfiguration`, `SettingsConfiguration` (`crates/core/src/health/model.rs:62-75`), plus separate checks for option expiry, quote sync, transfer integrity, etc. (`health/checks/`).
- **Four severity levels**: `Info / Warning / Error / Critical`; each issue has affected items, evidence, a `FixAction` (e.g. `sync_prices`, `migrate_legacy_classifications`), and a `NavigateAction` (route + query + button text).
- **Dismissible and recurring**: `health_issue_dismissals { issue_id, dismissed_at, data_hash }`; once `data_hash` changes, the same issue reappears, so dismissal cannot permanently suppress an issue that has become more severe (migration `2026-01-20-000001_health_issue_dismissals`, `pages/health/health-page-sheet.test.tsx`).
- **Deep links into business pages**: `/holdings?filter=negative|unclassified&healthContext=...` lets a health issue land directly on the corresponding filtered holdings view; a banner can clear the context (`pages/holdings/holdings-page.tsx:84-92,180-200`).

### 2.20 Internationalization

- **11 languages**: en, fr, de, es, pt-BR, zh, zh-Hant, ja, ko, it, ar (`i18n/locales.ts:3-15`).
- **21 namespaces**, lazy-loaded on demand, `load: "currentOnly"` keeps zh-Hant from collapsing into zh; language is an explicit setting and never switches automatically with the system.
- **RTL**: direction follows only the UI language; `<html dir>` is written before first paint by a store outside React; Base UI syncs via `DirectionProvider`.
- **Formatting**: language and region are two independent settings; each currency can override its region (`currency_formatting_regions`); time zone is a first-class setting used for calendar-day boundaries.

### 2.21 First-run onboarding

- 4 steps on desktop, 3 on mobile (`onboarding-page.tsx:24-25`): choose tracking mode (Holdings vs Transactions, each with an explicit explanation of its limitations) → preferences (base currency/time zone/language/format region) → appearance → Connect (desktop only).
- On completion, desktop goes to `/settings/accounts` and mobile to `/settings`.

### 2.22 Shortcuts and navigation modes

- **Command palette**: Cmd/Ctrl+K and Cmd/Ctrl+P, intercepted in the capture phase, ignoring editable targets; groups Recent / Add / Navigation / Appearance / Tools / Holdings / Accounts; on mobile it is a full-height "Quick launch" panel (`components/app-launcher.tsx:118-165,200-460`).
- **Tools group** has two maintenance actions: "Update market data " `#update-portfolio` and "Rebuild full history " `#recalculate-portfolio` (re-runs all valuations and returns); both have in-progress and disabled states (`app-launcher.tsx:287-312`, `adapters/shared/portfolio.ts:29`).
- **Stale valuation notice**: the `PortfolioUpdateTrigger` wrapping the Dashboard balance area shows a warning bar when the valuation is incomplete or stale, with direct "Update market data / Rebuild history" buttons and the as-of date (`pages/dashboard/portfolio-update-trigger.tsx:59-112`).
- **Navigation mode**: `sidebar | launchbar`, plus a separate focus mode, all persisted per profile.
- **Other**: Linux undo/redo remapping, F11 fullscreen, spreadsheet-style data-grid shortcuts (Ctrl/⌘+A/C/X/V, Delete, Tab, Shift+Enter to add a row, Ctrl/⌘+F to find); there is **no** global shortcut registry or shortcut cheat-sheet page.

### 2.23 Explicitly excluded / roadmap

The unchecked "Up Next" items in `ROADMAP.md:96-100`:

- **CLI for agents** — there is no `apps/cli` in the repo; the MCP stdio bridge is deferred.
- **Margin accounts** — only four account types, no margin.
- **Cross-account cost basis (ACB) and specific lot selection** — explicitly rejected in code.

There are other explicit exclusions in the source: UI/product policy for stock shorting (option shorting has shipped), rebalancing's "rank securities/accounts by merit" (listed as Never build), V1 rebalancing without tax lots/wash sales/lot disposal strategies/household optimization/broker order placement, MCP non-goals (no raw SQL, etc.), the loan model excluding escrow/insurance/penalties/revolving credit, spending MCP excluding receipt OCR, the server not doing runtime replacement/Web restore upload, and Portfolio not being an account-ledger consolidation.

### 2.24 Desktop/mobile host capabilities

| Capability | Description | Evidence |
|---|---|---|
| Native menu | macOS app menu, Edit menu (Undo/Redo/Cut/Copy/Paste/Select All), Settings…, Quit | `apps/tauri/src/menu.rs:20-63` |
| Menu-bar hiding | The "Show menu bar " setting persists to settings and toggles visibility at runtime; after hiding the menu on Linux, the page supplies Ctrl+Z/Shift+Z/Y | `apps/tauri/src/lib.rs:71-114`, `commands/settings.rs:78`, `apps/frontend/src/linux-undo-redo.ts:1-25` |
| Single instance + deep link | `tauri-plugin-single-instance` (with the deep-link feature); the `wealthfolio://` custom scheme and `connect.wealthfolio.app/deeplink` | `apps/tauri/Cargo.toml:75`, `apps/tauri/tauri.conf.json:54-64` |
| Window state | Remembers window size/position | `tauri-plugin-window-state` (`Cargo.toml:74`) |
| Auto-update | updater plugin + `createUpdaterArtifacts: v1Compatible`; the update dialog shows release notes and screenshots; for package-manager/Flatpak installs it only notifies and does not self-install | `tauri.conf.json:22,47`, `components/update-dialog.tsx:77-96`, `README.md:243-250` |
| Native file/dialog/Shell/log | the four official plugins fs, dialog, shell, log | `apps/tauri/Cargo.toml:27-31` |
| Mobile share | `tauri-plugin-mobile-share` | `apps/tauri/Cargo.toml:89` |
| Haptics | `tauri-plugin-haptics`, 59 call sites (tab switching, swipe start, pull to refresh, chart scrubbing, panel selection, period switching) | `Cargo.toml:83`, `hooks/use-haptic-feedback.ts` |
| Camera QR scanning | `@tauri-apps/plugin-barcode-scanner`, used only for device-pairing QR codes | `pairing-flow/enter-code.tsx:173` |
| System web auth | `tauri-plugin-web-auth` (Connect OAuth goes through the system browser session) | `Cargo.toml:86` |
| macOS title bar | `titleBarStyle: "Overlay"`; traffic lights float over the WebView; when there is no sidebar, `--titlebar-nudge` makes room | `tauri.conf.json:76`, `app-layout.tsx:54-63` |
| Database restore gate | Native startup first passes through `NativeDatabaseGate`; after restore, a toast asks whether to reconnect Connect | `features/database-recovery/native-database-gate.tsx`, `restored-portfolio-notice.tsx:1-30` |

### 2.25 Coverage checklist (for this round of follow-up checks)

Each item below was checked against the following criteria to avoid "the module is written but the details are not":

| Criterion | Count | Covered? |
|---|---|---|
| Frontend `<Route>` | 50 (including 21 settings subpages, 4 redirect stubs, dynamic addon routes) | All |
| Settings subpages | 21 | All |
| API modules | 36 (accounts, activities, addon_network, addons, agent_access, ai_chat, ai_providers, allocation_targets, alternative_assets, assets, cloud_backups, connect, custom_providers, data_exports, database_backups, device_sync, device_sync_engine, exchange_rates, goals, health, limits, market_data, net_worth, performance, portable_backups, portfolio, portfolios, secrets, settings, shared, spending, sync_crypto, taxonomies …) | All (`utilities/*` exports and database backups, `app/*` info and update checks, `events/stream` now included) |
| Tauri commands | 379 | Covered by module (commands/, mcp/, profiles, updater, menu, scheduler, domain_events, secret_store) |
| e2e cases | 112 | Used to cross-validate feature surfaces (incl. FX, cost basis, option expiry, bonds, loans, locale formats, mobile gestures, accessibility focus rings, etc.) |
| i18n namespaces | 21 | All |
| Rust crates | 13 | All |

This round added points that the first version missed or covered too coarsely:

1. **Import templates** can save/reuse column mappings, activity mappings, account mappings, and symbol overrides; each account also remembers its last mapping.
2. **Options are first-class assets**: OCC symbols, contract multipliers, expiry subtypes, and the health check's "expiry date not attached to a contract" fix.
3. **Bonds**: BondSpec, coupon frequency, Treasury curve pricing, face-value-fraction quotes, and the multiplier relationship.
4. **Exchange catalog**: full ISO 10383 MIC + provider routing rules, optional MIC on the asset form.
5. **Negative cash audit**: the account page locates the first negative valuation day and the activity that crosses zero.
6. **Manual snapshots**: enter holdings by date and multi-currency cash balances; the account page has a snapshots tab.
7. **Domain events → SSE**: 11 events drive recalculation; the Web side has `/api/v1/events/stream`.
8. **Connect sync run records**, sync history, plan cards, and the new-accounts-found modal.
9. **Device pairing QR code + camera scan + SAS verification**, recovery code, and restore operation view.
10. **Host capabilities**: native menu and menu-bar toggle, single instance + deep link, window state, auto-update and package-manager notice, native file/dialog/Shell/log, mobile share, haptics, system web auth, macOS Overlay title bar, database restore gate (§2.24).
11. **Default return metric** setting (`twr | irr | valueReturn`).
12. **Spending module details** (§2.16): 76 seed categories (52 spending / 17 income / 7 savings), 7 seed event types, category exclusion including descendants, activity splitting by category, rules with four match types + six amount conditions + preset versioning, budget groups and group_buffer, and the `CalculationQuality` unconverted notice.

---

## 3. UI and design system

### 3.1 Design-system package `packages/ui`

- **Positioning**: `@wealthfolio/ui` 3.13.1, "built on shadcn/ui and Tailwind CSS", exporting `.`, `./chart`, `./styles`. shadcn config `style: default`, `baseColor: slate`, `cssVariables: true`, `iconLibrary: lucide`.
- **The primitive layer is Base UI, not Radix**: `@base-ui/react/*` covers dialog, menu, select, popover, toggle, radio, scroll-area, separator, switch, tabs, tooltip, accordion, alert-dialog, avatar, checkbox, collapsible, progress, input, direction-provider.
- **Scale**: `components/ui/` 68 components, `components/common/` 8, `components/data-grid/` 13 files (~8.8k lines), `components/financial/` 10.
- **Tailwind v4 CSS-first**: `styles.css:1` is only `@import "tailwindcss"`; `@theme inline` maps semantic roles to host variables, and the package itself carries no values; no `tailwind.config.js`.

### 3.2 Design tokens

`apps/frontend/src/globals.css:85-443` defines:

- **Semantic colors**: the full `background…ring` set.
- **Status triples**: `success/warning/destructive/info-subtle{-foreground,-border}`, bringing status text to 4.5:1.
- **Gain/loss roles**: `--gain*`, `--loss*`, `--loss-blue`.
- **Allocation drift**: `--allocation-over` / `--allocation-under`.
- **Charts**: `--chart-1..9`, `--chart-stone`, `--series-1..8`, `--heatmap-*`, `--fi-stream-1..5`.
- **Layout**: `--spacing-sidebar` (13.75rem), `--spacing-sidebar-collapsed` (4.375rem), safe-area `--inset-*`, mobile nav height and offset.
- **Controls**: `--control-size` / `--input-height`, no smaller than 2.75rem on touch screens.
- **Per-theme component tokens** (`themes/definitions/classic.css:7-90` as the contract): `--radius`, `--button-radius/-image/-shadow/-border/-weight`, `--card-radius/-border/-shadow`, `--popup/dialog/badge/segmented-radius`, `--field-*`, `--switch-*`, `--overlay-*`, `--sheet-bg`, `--popup-shadow`, `--card-title-*`. **Themes only change tokens and never write selector rules**, so the consumer's own classes still apply (tailwind-merge discards token classes).

### 3.3 Fonts and typography

- Self-hosted Fontsource: **Inter Variable** (sans), **Merriweather** (serif), **JetBrains Mono** (mono), plus **Rubik Arabic** appended to every font stack via `unicode-range` (`globals.css:9-38`).
- **IBM Plex Mono is an unused dependency**: installed but never imported or referenced.
- **Font sizes are a closed set**: after `--text-*: initial`, reset to `2xs .6875rem` … `3xl 1.875rem`, plus `--text-display 2rem` (1.1 line height, −0.03em tracking), shrinking to `min(1.875rem, 8.25vw)` below 48rem.
- Extra breakpoint `xs = 26.875rem`; Arabic forces normal letter-spacing; `tabular-nums` is used 516 times.
- **`font-heading` is used 7 times but never defined** (`components/header.tsx:57,64` etc.).

### 3.4 Themes

8 theme definitions in `apps/frontend/src/themes/definitions/`, generated by `scripts/theme-generate.mjs`:

| Theme | Characteristics |
|---|---|
| **Signature** (default) | Sans-serif; light-gray page, near-white cards, charcoal glass pills, pale purple info |
| **Classic** (baseline) | Monospace; Flexoki base; semantic roles inherit from the source |
| **Ember** | tweakcn "Claude +" geometry, warm paper colors, 36px controls |
| **Cupertino** | Sans-serif; iOS 26.5 grouping, 26pt corners, pills |
| **Newspaper** | Square corners; dividers instead of shadows |
| **Cyber** | Dark mode; tight corners, glow |
| **Terminal** | Monospace, dark; green on black |
| **Poster** | Sans-serif; neo-brutalist pale purple, black outlines + hard offset shadows |

- **Generation rules**: the baseline theme outputs `:root`/`.dark`, other themes output `:root[data-theme="<id>"]` (+ `.dark`); unset roles inherit Classic, and unknown IDs fall back to Classic; 30 required roles must be set in both light and dark modes; validation rejects non-token declarations, `!important`, `url()`, and any rule that selects a component.
- **Three independent axes**: `data-theme`, `data-gain-colors`, `data-text-size`.
- **Light/dark**: `light | dark | system`; `system` listens to both `matchMedia` and the native window theme (iOS/Android always report light); `index.html` has a pre-paint script to avoid flicker.
- **Gain/loss colors**: `green-up` (default), `red-up`, `red-up-blue-down`; what switches is the **role**, not the component, and the treemap color scale switches in sync.
- **Text size**: `small | default | large | extra-large` → root font size 87.5/100/115/130%, cached per device, initially following the system font scaling.
- **No global density setting**: density is per-surface (Activity's compact view, data-grid row heights 36/56/76).

### 3.5 App shell and navigation

- **Shell** (`pages/layouts/app-layout.tsx:50-53`): the mobile nav condition is `isMobile || isMobileViewport` (iPad is treated as desktop); bottom nav or launch bar; desktop focus mode has no navigation.
- **Sidebar** (`navigation/app-sidebar.tsx`): `hidden md:flex`, 300ms wide/narrow toggle (disabled under reduced motion), collapsed by default; contains a 3D flipping logo, a search button composing ⌘K, main navigation, pinnable addons, an addon dropdown, Connect status, secondary navigation, Web logout, a collapse toggle, and the profile menu. The active state is a `bg-secondary` fill + `aria-current="page"`.
- **Main navigation**: Dashboard, Insights, Holdings, Activities, Goals, Assistant; secondary: Settings. **Spending has no top-level entry** and is fully folded into the Dashboard/Insights tabs.
- **Mobile navigation** (`navigation/mobile-navbar.tsx`): Android uses a Material 3 labeled bar + pill indicator; other platforms use a LiquidGlass floating pill. Portrait shows 3 main items (2 when a pinned addon exists) + Search + More; landscape shows one more; pinned addons crowd out Holdings to stay ≤5. Each switch triggers haptic feedback; More is a floating Sheet with a profile row and grouped navigation.
- **Mobile stack** (`mobile-stack/`): an iOS-style stack per tab, with browser history still the sole authority; iOS curve `0.42s [0.32,0.72,0,1]`, the underlying layer shifts 0.3 and dims 0.08, each tab retains the top 3 screens, the last 3 tabs stay mounted; non-top layers are `inert`; edge swipe starts at 20px, activates at 8px, cancels at 10px vertical, commits at 40% or .35px/ms, ignoring `[data-no-swipe-drag]`; the Android back button handles "close overlay → pop stack (incl. unsaved guard) → back to home → exit".
- **Launch bar**: bottom-centered glass pill, 15 items visible, overflow in a separate pill dropdown.
- **Command palette**: see §2.22; on desktop a `CommandDialog` (max-w-180, 1.75rem corners), on mobile a full-height Sheet.

### 3.6 Responsive and platform adaptation

- **Behavior breakpoints**: `useIsMobileViewport()` < **768px**, `useIsCompactTableViewport()` < **1024px**, `useViewportBelow(n)`; the UI package's `useIsMobile()` ≤767px. CSS breakpoints `xs 430 / sm 640 / md 768 / lg 1024 / xl 1280` (used 953/418/196/29 times respectively), plus 45 container queries.
- **Dialog automatically becomes a Sheet**: `dialog.tsx` transparently swaps to a bottom Sheet below 768px (`--overlay-max-height:90dvh`); `AlertDialog` and `CommandDialog` inherit this behavior; there are also 37 explicit `side="bottom"` cases.
- **Mobile-specific components**: `HoldingsTableMobile`, `ActivityTableMobile` (virtualized + infinite scroll), `AlternativeHoldingsListMobile`, mobile filter Sheet, `MobileActivityForm`, iOS-style `form-rows` + `SheetScreen` nested selectors, and popover↔sheet switching for `ResponsiveSelect`/`CurrencyInput`/`SearchableSelect`/`DateRangeSelector`.
- **Global mobile reset at ≤1024px** (`globals.css:848-1005`): forces `max-width:100vw`, `overflow-x: clip`, zeroes minimum sizes on `.flex/.grid`, with an allowlist and a `revert-layer` escape hatch.
- **`usePlatform()`** exposes `platform, isMobile, isDesktop, isIOS, isAndroid, isMacOS, isWindows, isLinux, isWeb, isTauri, loading`; under Tauri it reads native values, on Web it uses the UA (including iPadOS disguising itself as Mac); module-level cache; 17 call sites.
- **Touch targets**: every size has `pointer-coarse: min-h-11` / `max-lg:min-h-11`; `icon-xs` uses `::after` to keep a 36–48px hit area.

### 3.7 Reusable patterns

- **Data grid** (`packages/ui/src/components/data-grid/`): `use-data-grid.ts` at 3374 lines is the engine, with core/filter/sort models, `useVirtualizer` (overscan 6, scroll reset 150ms, no element measurement on Firefox), CSS-variable column widths, cell selection + clipboard, IME guard, find, row add/delete/paste, file cells, and RTL. 13 cell variants (short text/long text/number/URL/checkbox/radio/multi-select/date/date input/date-time/file/symbol/currency). Row heights 36/56/76/extra-tall. Consumers: activity grid, import review grid, spending transactions grid; the lighter `data-table/*` still backs Holdings.
- **Overlays**: all overlays live in `OverlayViewport`, follow `visualViewport`, are height-limited by `--overlay-max-height`, and re-scroll the focused field when the keyboard appears.
- **Forms**: RHF + Zod bound in 52 files with 137 `zodResolver` call sites; amount/quantity inputs use react-number-format (8-decimal precision, aria passthrough).
- **Empty states/skeletons/hints**: the `Empty` family (5rem circular icon) 206 times; `Skeleton` 548 times, sized to match the final geometry as closely as possible; the Sonner global singleton (top-center on mobile, flipped to the logical side under RTL, custom glass style, colored by type, 106 call sites).
- **Page primitives**: `PageHeader` (sticky, `bg-background/80 backdrop-blur-xl`, adds border and shadow after 10px of scroll, `pt-safe`, back button, Tauri drag region, 25 usages); `DashboardCard` (title + inline subtitle + trailing actions/uppercase meta); `Page`/`PageContent` publish `data-ptr-content`, `data-page-content` for pull-to-refresh and navigation avoidance.
- **Animated numbers**: `@number-flow/react` in `GainAmount`, `GainPercent`, and the balance header (lazy-loaded).

### 3.8 Accessibility

- **Done well**: contract contrast tests enumerate the roles each theme must define and assert body text ≥4.5:1 and rings ≥3:1 for **8 themes × light/dark** (`e2e/design-system/colors.spec.ts:8-50`); axe scans the gallery and every opened overlay (WCAG 2.1 A/AA); keyboard tests cover tabs, toggle groups, and overlay focus open/close; reduced motion has a global rule + `MotionConfig reducedMotion="user"`; RTL has dedicated tests and mirrored visual baselines; touch targets are tested at 320/1024px, LTR/RTL, Classic/Ember; safe areas have landscape/portrait tests.
- **Caveats**: **axe records a snapshot of violation counts rather than requiring zero violations**, and an official comment notes "the primitives cannot currently pass cleanly", so it cannot be used as a compliance statement; there is **no skip link**; the design-system test suite runs **on demand, not in CI**; only `design-ratchet` and `themes:check` gate PRs.

### 3.9 Design-debt ratchet

`scripts/design-ratchet.mjs` runs a **per-file debt ratchet** over non-test TS/JS in `packages/ui/src` + `apps/frontend/src`, with the baseline in `scripts/design-ratchet.json`, and counts can only decrease:

| Metric | Meaning | Current baseline |
|---|---|---|
| `rawColors` | palette classes, hex, `rgb()/hsl()/oklch()` | **343 sites / 51 files** |
| `signColors` | choosing success/destructive by value sign, including treemap `--heatmap-positive/negative-*` | 75 / 23 |
| `statusTints` | `bg-{success,warning,destructive,info}/≤30` | 31 / 15 |
| `fontSizes` | `text-[11px]` etc. outside the type scale | 10 / 3 |
| `physicalDirections` | `ml/mr/pl/pr/left/right/text-left\|right/...` (recognizes `ltr:`/`rtl:` variants) | 9 / 4 |
| `pxSizes` | any px except borders/rings/shadows/outlines and ≤4px hairlines | 0 |

A rising file count fails and prints the delta and fix suggestions; `--update` resets the baseline; renaming a file hands its budget to the new path. It mainly freezes legacy color debt (55 of them in `spending/components/color-picker.tsx`) rather than mandating cleanliness.

### 3.10 Screen-by-screen composition summary

| Page | Composition |
|---|---|
| **Dashboard** | `Page` → period caption + `PeriodNavigation` → animated balance + privacy toggle + health indicator (outer `PortfolioUpdateTrigger` warns of a stale valuation) → period gain/loss → full-width history chart (`h-70`, gradient fill colored by sign, overlaid with `IntervalSelector` + date picker) → container-query two columns: `AccountsSummary` / `TopHoldings` (≤7, stacked avatars, performance mode popover) + `SavingGoals` |
| **Holdings** | Three tabs sharing an account range selector, edit mode, `ActionPalette`; Investments: summary bar (Assets/Debts/Net Worth) + desktop table / mobile cards + grouped collapsed view; Assets/Liabilities: alternative asset table/list, liability overview, asset detail Sheet, valuation update, quick add, classification Sheet |
| **Activity** | Two tabs; three renderings (mobile virtual table / editable grid / day-grouped collapsed table + infinite scroll + pagination); filters (search, account, type, status, range); `NeedsReviewBanner`; the form switches between desktop and mobile |
| **Insights** | Four tabs; Overview is a 15-widget draggable grid + value bar + donut card + composition treemap + account explorer + goal rails + movers/concentration cards + holdings table + allocation targets workspace |
| **Spending** | Budget page = header + month switcher + `BudgetEditor`; entry page = cash/transfer form; transactions tab = filter bar + bulk bar + day headers + transaction cards (review highlight, quick classify/event, split Sheet) + wide-screen grid; insights = three-stage narrative page |
| **Goals** | List: header + new + serif numeric summary + responsive card grid (sm:2, xl:3) + archive collapse; details: header + tabs (overview / risk-lab / retirement), retirement planning uses `--fi-stream-*` and serif headings; edit: RHF+Zod dialog, contribution editor, custom lever sliders, projection export |
| **Settings** | Below 1024px a card-style index; above it a sticky `w-60` sidebar + a single `<Outlet>` (deliberately only one, to avoid hidden pages running side effects); each page has `SettingsHeader` + `Separator` + `Card` forms |
| **Other** | Assistant uses `@assistant-ui` (its own `.aui-*` CSS, print styles hide the input area, deliberately not stacked); Connect; Health; Account/Asset details; import wizard (animated step indicator); Onboarding (standalone layout + drag region); Login/Profile shell and lock screen |

---

## 4. Charts overview

### 4.1 Technology and primitives

- **Sole chart library**: Recharts 3.10.1; no d3/nivo/visx/victory/chart.js/echarts/highcharts/apexcharts. Recharts and `@wealthfolio/ui/chart` are also exposed to addons through the iframe sandbox (`apps/frontend/src/addons/iframe/host-dependencies.ts:18,62,70`).
- **Shared primitives**:
  - `packages/ui/src/components/ui/chart.tsx`: `ChartContainer` (injects `--color-<key>` per theme, wraps a `ResponsiveContainer`), `ChartStyle`, `ChartTooltip`, `ChartTooltipContent` (renders only when `active` and the payload is non-empty; `dot`/`line`/`dashed` indicators; passes only `aria-*`/`data-*` through to the outer div), `ChartLegend`/`ChartLegendContent`, `ChartConfig`, `useChart`.
  - `packages/ui/src/chart.ts`: `export * from "recharts"` + custom exports, for addons.
  - `packages/ui/src/components/common/donut-chart.tsx`: `DonutChart` + `chartSliceColor`, shared by all allocation rings.
  - `packages/ui/src/components/ui/budget-gauge.tsx`: SVG ring, **no consumers at all**.
- **Note**: the `apps/frontend/src/components/chart-tooltip-content.tsx` mentioned in the task list **no longer exists** at this commit; only its test remains; the implementation lives in `packages/ui/src/components/ui/chart.tsx`.

### 4.2 Chart inventory (45 numbered entries = 44 actual drawn visualization surfaces + 1 color engine, grouped by page)

Legend: **R** = Recharts, **H** = hand-written SVG/DOM. Entry 10 is the color engine, listed in the table only to explain where #9's colors come from.

#### Portfolio / performance / net worth

| # | Chart | File | Type | Interaction | Location |
|---|---|---|---|---|---|
| 1 | Performance main chart | `components/performance-chart.tsx:148` | R `ComposedChart`: filled `Area` for the activity series + N comparison `Line`s | Tooltip ranks in descending order (≤6 rows + "+N", the activity row always kept); hover cursor; **no zoom/brush/legend toggles**; optional end labels | Insights › Performance › "Performance" card |
| 2 | Investment/account history | `components/history-chart.tsx:141` | R `AreaChart`, `stackOffset="sign"`, dual axes hidden | Hover/touch scrub shows a dashed net-contribution line (opacity 0→0.8) + second-row tooltip; snapshot `ReferenceDot` + B/S/SP/A letter markers are clickable; the tooltip flips below at <1025px; mobile scrub haptics | Dashboard, Account page, AI valuation tool |
| 3 | Asset quote history | `components/history-chart-symbol.tsx:64` | R `AreaChart`, X hidden, Y shown only for ALL/1Y | Tooltip includes price + that day's buy/sell/split rows (quantity × price); average cost dashed `ReferenceLine` + price on the right; activity markers open `ActivityDateSheet`; tooltip `zIndex:40` | Asset detail price card, alternative asset page |
| 4 | Net worth chart | `pages/net-worth/net-worth-chart.tsx:127` | R `AreaChart`, Y/X hidden | Tooltip adds an assets and liabilities breakdown; **inlines a copy of the 80ms-throttled scrub haptics**; zero line dashed `4 4` with a `0` label | Dashboard › Net Worth |
| 5 | Category trend (drawer) | `net-worth/components/category-trend-chart.tsx:11` | R `AreaChart`, no axes | No tooltip | Net Worth breakdown row drawer |
| 6 | Income history | `pages/income/income-history-chart.tsx:69` | R `ComposedChart`: cumulative `Area` (right axis) + 2 groups of `Bar`s; the second mode stacks by account | View toggle Combined / By account (only appears with >1 account); `ChartLegend` only on desktop (combined mode forces an empty payload); **writes its own `window.innerWidth < 768` listener** instead of the shared hook | Insights › Income |
| 7 | Currency pie chart | `income-page.tsx:306-360` | R `Pie` + `Cell` | `cursor={false}`, `allowEscapeViewBox`, reversed under RTL | Insights › Income KPI card |
| 8 | Performance comparison table (chart companion) | `performance-page.tsx:1040` | DOM `<table>` | Clicking a row selects a series, the eye button toggles drawing, **scrubbing shows each series' value for that day** | Below the Performance main chart |

#### Holdings / allocation

| # | Chart | File | Type | Interaction | Location |
|---|---|---|---|---|---|
| 9 | Composition treemap | `pages/holdings/components/composition-chart.tsx:282` | R `Treemap` + custom rect/text | Tiles are `/holdings/:id` links; color = return rate (daily/pnl/return); custom card-style tooltip; the return-rate and symbol/name toggles persist; `ResizeObserver` measures width | Insights › Overview › Composition |
| 10 | treemap color engine (not a graphic, color only) | `treemap-palette.ts` | Pure TS | Uses canvas to resolve `--heatmap-*` to sRGB; `MutationObserver` watches `class`/`data-theme`/`data-gain-colors`; WCAG contrast picks the label color; saturation ramp `t = m/(m+k)` | Used by #9 and the explorer |
| 11 | Drillable donut (asset class/region/industry) | `drillable-donut-chart.tsx:34` | R `PieChart` (180°→0° half ring, shared `DonutChart`) | Hover swaps the center label + active ring; drills down if there are children, otherwise calls back to open the configuration Sheet; breadcrumb up; an emptied hierarchy returns to the root automatically | Insights › Overview ×3 |
| 12 | Drillable account donut | `drillable-account-chart.tsx:33` | Same as above | Drills down on multi-account groups, calls back directly on single-account groups; breadcrumb; the unavailable state links to `/health` | Insights › Overview › Accounts |
| 13 | Allocation donut (current vs target) | `pages/allocation-targets/components/allocation-donut.tsx:25` | R `Sector` drawn row by row | Hover pops a sector out 5px and dims the rest to 0.3, the center shows category/%/amount/above-or-below target; shares hover state with the row list | Allocation targets › Current vs target |
| 14 | Holdings donut (highlight card) | `pages/insights/overview/holdings-donut-card.tsx:77` | H: SVG `path` arcs (0–100 viewBox) | Hover/focus a chip or arc → arc thickens by +2.5, the rest drops to 35% opacity, the center swaps values; chips are real `<Link>`s; `role="group"` + `aria-label`, svg `aria-hidden` | Insights › Overview › Holdings |
| 15 | Compact allocation strip | `holdings/components/compact-allocation-strip.tsx:44` | H: flex stacked bar + legend chips | Segment hover tooltip (% + amount), click/keyboard callback; `role="button"`, `tabIndex` | Holdings › allocation Sheet |
| 16 | Portfolio explorer segmented bar | `insights/overview/portfolio-explorer.tsx:92` | H: flex bar | `title` tooltip only; labels use WCAG-readable colors; text shown only at ≥8% | Insights › Overview |
| 17 | Goal rails | `insights/overview/target-rails-card.tsx:47` | H: width-percentage bars | Horizontal scroll | Insights › Overview › Targets |

#### Spending

| # | Chart | File | Type | Interaction | Location |
|---|---|---|---|---|---|
| 18 | Spending comparison bars | `spending-tab-content.tsx:1219` | R `BarChart` + `Cell` | Clicking a single bar jumps to `/activities?tab=spending&from&to` (clamped to the current range); future buckets use `FUTURE_BAR` and are not clickable; dashed average; tooltip shows current period/previous period/delta | Dashboard › Spending |
| 19 | Spending category treemap | `spending-tab-content.tsx:1713` | R `Treemap` | Clicking a tile enters the category ledger; `role="button"`, `tabIndex`, `aria-label`, Enter/Space; decorative `<text>` is `aria-hidden`; labels hidden below 56×32px | Dashboard › Spending › Where it went (map view) |
| 20 | Spending category ranking bars | `spending-tab-content.tsx:1940` | H: stacked flex bars + grouping rows | `title` tooltip; groups collapsible; clicking a row enters the category list | Same as above (list view) |
| 21 | Budget line card | `spending/components/budget-line-chart-card.tsx` | **Pure H**: `viewBox="0 0 320 110"` paths + `preserveAspectRatio="none"` + `non-scaling-stroke` | Cumulative actual (solid), historical median pace (dashed `3 4`) or target pace, target/forecast pills; each category has an SVG ring (56px, dasharray) clickable into the ledger; month ‹ › | Dashboard › Spending right column |
| 22 | Day-of-week × hour heatmap | `reports/insights/when-you-spend-card.tsx:43` | H: CSS grid divs/buttons | Cell `title` (date range + amount); when `onCellClick` is passed each cell is a `<button>` opening `HeatmapCellSheet` | Spending insights › When you spend |
| 23 | Event timeline | `reports/insights/events-timeline-card.tsx:53` | H: single `<svg>` | Daily spending area + line, dashed normal pace, event highlight rectangles and bands, month grid, today dot; clicking/hovering an event band selects it and syncs the detail panel; ‹ › pages the window | Spending insights › When & where |
| 24 | Event sparkline | `reports/insights/event-detail-panel.tsx:725` | H: 80×22 path | None | Event detail panel |
| 25 | Category sparkline (What changed) | `reports/insights/what-changed-stage.tsx:622` | R `AreaChart` (no axes, no tooltip) | The card is a `role="button"` that enters the category; the pill shows ↑/↓ % | Spending insights › What changed |
| 26 | Money-flow Sankey | `reports/insights/money-flow-chart.tsx:95` | R `Sankey`, `accessibilityLayer={false}`, custom nodes/links | Hover highlights that node's lineage and dims the rest; tooltip shows share and members; **click to zoom** into a group/category; roving-tabindex keyboard navigation (Tab once, arrow keys, Home/End, Enter/Space); on mobile, tap toggles the tooltip and the category column is omitted; `clipPath` reveal (disabled under reduced motion) | Spending insights › Where I am › Money flow |
| 27 | Net cash flow card | `reports/insights/where-i-am-stage.tsx:733` | H: 1.5px progress bar | None | Spending insights › Where I am |
| 28 | Pace table | `where-i-am-stage.tsx` (`computePace` L307) | H: bars + pace ticks | Tick `title` | Same as above |
| 29 | Category hierarchy row bars | `reports/category-hierarchy-table.tsx:362` | H: 1.5px bars | Row expand/sort/click | Spending insights › Where I am |

#### Goals

| # | Chart | File | Type | Interaction | Location |
|---|---|---|---|---|---|
| 30 | Retirement portfolio projection | `retirement-planner/components/retirement-portfolio-chart.tsx:364` | R `AreaChart`: `portfolio` (filled, colored on/off-track) + `target` (dashed `6 4`) | X is "Age N"; Y `[0, max*1.22]`; tooltip lists start/end portfolio, required capital, contributions, income, spending, withdrawals, net change; **target milestones** (`ReferenceDot` + icon, dashed ring, overlap-free stacking), hover/focus shows a card, Enter/click opens the goal; FI reference line `4 3`; retirement line; line annotations with amount labels | Goals › Retirement plan |
| 31 | Retirement coverage | `retirement-coverage-chart.tsx:148` | R `AreaChart` + `Line`: stacked retirement income + portfolio withdrawals + gap, dashed planned spending | Tooltip: planned spending, income used, withdrawals used, uncovered, tax, coverage (three colors for ≥100/≥75/other) | Goals › Retirement plan |
| 32 | Monte Carlo fan | `risk-lab-page.tsx:837` | R `AreaChart`: invisible p10 + band + p50 line | Tooltip lists P90/P75/P50/P25/P10; target age and median FI reference lines with captions | Goals › Risk lab |
| 33 | SORR scenario comparison | `risk-lab-page.tsx:1682` | R `LineChart`, one line per scenario | Multi-row tooltip; scenario 0 is a 2.2px solid line, the rest dashed `4 4` | Risk lab |
| 34 | Sensitivity matrix | `risk-lab-page.tsx:1167` | H: `<table>` heatmap cells | Baseline cell outlined; success/warning/destructive gradient by delta | Risk lab |
| 35 | Save-up projection | `save-up/components/save-up-projection-card.tsx:117` | R `AreaChart` + `Line`: nominal area, ±2% return band, dashed target | X is **numeric time** (so sub-month steps draw correctly); Y hidden; tooltip lists forecast/target/high/low rates; vertical plan-end line + date; two end `ReferenceDot` labels | Goals › Save-up › Projection |
| 36 | Savings milestone track | `save-up/components/savings-milestones-card.tsx:62` | H: track + dots | None (static, achieved vs projected date) | Goals › Save-up details |
| 37 | Goal progress bar | `goals/components/goal-card.tsx:67` | H: bar + 20 segment dividers | None | Goals card |

#### Other

| # | Chart | File | Type | Interaction | Location |
|---|---|---|---|---|---|
| 38 | Budget ring/gauge | `packages/ui/src/components/ui/budget-gauge.tsx` | H: two SVG `circle`s + dasharray | Card `onClick` | **Unused** |
| 39 | Loan balance timeline | `alternative-assets/components/loan-timeline.tsx:325` | R `AreaChart`, `accessibilityLayer` | Solid history + dashed `4 4` forecast; tooltip includes balance, confirmed/estimated labels, that day's events; event markers (renewal icon/payment dots) focusable/editable; today/renewal/payoff reference lines; YTD/1Y/5Y/ALL pills | Asset details › Alternative assets › Loan |
| 40 | Loan principal-paid ring | `loan-summary-strip.tsx:57-74` | H: SVG `circle`, `pathLength="100"` | None | Same card header |
| 41 | Net worth composition bar | `net-worth/components/composition-bar.tsx:13` | H: flex bar | Tooltip per segment (name + %) | Net Worth breakdown table |
| 42 | Momentum bar | `net-worth/components/momentum-card.tsx:23` | H: div bars + zero axis | `title` per bar | Net Worth › Momentum |
| 43 | Velocity table | `net-worth/components/velocity-card.tsx:33` | H: 1px bars | None | Net Worth |
| 44 | AI holdings treemap | `ai-assistant/components/tool-uis/holdings-tool-ui.tsx:637` | R `Treemap` | `TreemapTooltip` | AI assistant holdings result |
| 45 | AI monthly income bars | `tool-uis/income-tool-ui.tsx:400` | R `BarChart` | Thins X labels when >12 months; tooltip shows month + amount | AI assistant income result |

### 4.3 Color conventions

- **Semantic gain/loss tokens** (`globals.css:471-525`): `--gain → --success`, `--loss → --destructive`; `[data-gain-colors="red-up"]` swaps the two and swaps the heatmap scale in sync; `red-up-blue-down` points `--loss` at the theme's `--loss-blue`. Values and deltas use `text-gain`/`text-loss`; **errors and confirmations always use success/destructive** and must not borrow gain/loss colors.
- **Categorical palette**: `--chart-1…9` (donuts, bars, income by account); Classic deliberately excludes red ("red would read as a loss"). `chartSliceColor(index)` cycles the first 7 colors, then blends 50% toward `--card`, so the long tail reads as "the rest".
- **Comparison palette**: `--series-1…8`, guaranteed ≥3:1 on cards; `PERFORMANCE_CHART_COLORS` maps them.
- **Dedicated colors**: `--chart-stone` (previous-period bars), `--net-worth` (net worth line, gold in Classic, deliberately neither gain nor loss), `--investments` (= `--gain`), `--heatmap-*`, `--fi-stream-1…5` (retirement income streams).
- **Behavior and risk coloring occurs only on validated roles**, with no per-component redefinition.

### 4.4 Line-style semantics

| Meaning | Encoding | Example |
|---|---|---|
| Previous period | neutral `--muted-foreground` at 40% opacity, or `--chart-stone` | Income previous-period bars, spending comparison bars |
| Benchmark / other series | `--series-N` at 0.75 stroke opacity, 1.5px; the activity series drawn last and strongest (2.25px area) | Performance chart |
| Target / required | dashed, no fill (`6 4`) | Retirement target, coverage planned spending, Save-up target |
| Net contribution | dashed `5 5`, opacity 0→0.8 on hover | History chart |
| Pace / average / reference | dashed `3 3`/`3 4`/`4 3`, about 0.35–0.5 opacity | Budget pace, spending average, loan today/renewal, FI age |
| Forecast / projection | dashed `4 4`, 0.6 opacity | Loan forecast |
| Zero line | `--muted-foreground` 0.4–0.45, sometimes dashed `4 4` with a `0` label | Performance, net worth, cash flow |
| "Not real data" | diagonal hatching (`--bar-stripe`) or folded into `+N` | Sankey "more" nodes, budget overspend hatching |
| Future buckets | separate `FUTURE_BAR` fill and non-interactive | Spending comparison |

### 4.5 Axes, tooltips, and number formatting

- **Percentage axis**: `performance-chart-axis.ts` uses the `PERCENT_STEPS` ladder (0.001…100) to pick the smallest step that yields ≤5 (desktop)/≤3 (compact) intervals; ticks are rounded (no floating-point drift, normalized `-0`); decimal places are derived from the step (`2.5% → 1`, `0.25% → 2`).
- **Date axis**: never a fixed index interval. `performanceAxis` uses evenly spaced days for ≤92 days, then month starts, then year starts; labels add the year when months repeat or the span exceeds 366 days; an optional `edgeGap` keeps half-cut labels off the phone edge.
- **Amount axis**: almost uniformly `formatCompactAmount(value, currency)`, with exact values via `formatAmount` inside tooltips; in privacy mode both axis and tooltip values are replaced with `••`/`••••` (some charts use `***`).
- **Two tooltip families**: the shared `ChartTooltipContent` (simple config-driven) + 14 custom renderers (performance ranking, net contribution, activity list, retirement, coverage, Save-up, Sankey, etc.). Custom tooltips share a look (`bg-popover`/`bg-background`, `border`, `rounded-md`, `p-2`, `text-xs`, `shadow-md`, `tabular-nums`, `pointer-events-none`), but **there is no shared card primitive**, so padding and typography drift.
- **Legends**: only the income chart wires up `ChartLegendContent`; other charts use in-card colored chips/badges instead; the orphaned cash-flow chart uses Recharts' native `Legend`.
- **Hidden axes are the default for the value-history family**: the history chart, net worth, category trend, and loan timeline all rely on header numbers and period selectors for scale, avoiding ticks competing with the area visually.

### 4.6 Period selectors and their chart bindings

| Selector | Options | Persistence | Charts driven |
|---|---|---|---|
| `IntervalSelector` | `1D 1W 1M 3M 6M YTD 1Y 5Y ALL`, default 3M | optional `storageKey` | History chart (Dashboard, Account, asset page default 3M, alternative assets ALL), AI valuation |
| `DateRangeSelector` | `1D…5Y ALL` + custom calendar, supports `hiddenRanges` (performance hides 1D) | all on page | Performance chart |
| `SpendingPeriodSelector` | `1W MTD LAST_MONTH 3M 6M YTD 1Y` | page + shared selection with the Dashboard tab | All spending report charts |
| `IncomePeriod` | `YTD LAST_YEAR ALL` | page state | Income history |
| Loan range pills | `YTD 1Y 5Y ALL` | local | Loan timeline |
| Budget month ‹ › | month by month, capped at the current month | `?month=` link | Budget line |

All selectors are tagged `data-no-swipe-drag`, so horizontal dragging scrolls the pills rather than switching mobile pages. The Dashboard also adjusts chart domain span by period: `minDomainSpanRatio` 1D/1W 0.035 → 1M/3M 0.08 → 6M/YTD/1Y 0.16 → 5Y/ALL 0.2; net-contribution cap ratios 1.4/2.2/2.8 (`dashboard-content.tsx:34-70`).

### 4.7 Scrubbing, haptics, responsiveness, accessibility, performance

- **Scrubbing + haptics**: `use-chart-scrub-haptic.ts:10` fires a selection haptic at most once per 80ms per new tick; consumers are the performance and history charts. `useHapticFeedback` is a no-op on non-Tauri/mobile and dynamically imports `@tauri-apps/plugin-haptics` on demand. **The net worth chart inlines a copy of the same 80ms throttle**, which is worth merging.
- **Touch state machine**: the performance chart ignores a late `touchmove` after `touchend` and suppresses the browser's simulated mouse events after touch; the history chart fires haptics only while a finger is down.
- **On phones the performance chart replaces the tooltip with page-level numbers**: `onScrub(date)` lifts the date to the page, replacing the Return headline number and showing the `start – scrubbed date` range; the comparison table also shows each series' value for that day. The history chart achieves the same via a "second-row tooltip".
- **Responsive**: `useIsMobileViewport()` = <768; `useViewportBelow(1025)` for tooltip flipping; `useIsCompactTableViewport()` <1024. Every interactive chart surface is tagged `data-no-swipe-drag`. Phone-specific variants: performance compact mode (thinning, no tooltip, mirrored y labels, right axis), income (fewer x labels, narrower bars, no right axis, no legend), Sankey (no category column, smaller gutter, tap-style tooltip), spending heatmap (8-hour buckets), spending insights replaces the timeline with a calendar card.
- **Fixed heights dominate**: `h-70` (Dashboard/net worth), `h-120` (account), `h-125` (composition), `h-55` (spending treemap), `h-65` (orphaned cash-flow chart), `h-27.5` (budget line), 280/300/320px (goals). Only the retirement chart and Sankey lay out annotations by width.
- **`RenderableChartContainer`**: because `ResponsiveContainer` does not render until it has a size, this component measures width with a `ResizeObserver` and passes `initialDimension` (`minWidth/minHeight 0`), with a `fallback` slot.
- **Accessibility (clearly tiered)**:
  - **Yes**: Sankey (`role="group"` + `aria-label`, node `role="button"/"img"`, `aria-describedby` tooltip, roving tabindex, arrow keys/Home/End, `accessibilityLayer={false}` to avoid a second SVG tab stop), spending treemap tiles, retirement milestones, holdings donut, allocation strip, loan timeline.
  - **No**: the value-history family, performance chart, income chart, net worth chart, coverage/Save-up/Risk Lab charts, budget line, heatmap, and progress rings all lack `role="img"`, `aria-label`, or descriptions, and the only data channel is hover; Recharts' built-in accessibility layer is not disabled, but nobody provides a text summary.
  - **No table fallback**: the only table companion is `ComparedSeriesTable` on the performance page, and it is a sibling of the chart rather than a replacement; there is no `aria-live` (mobile scrubbing pushing values into the page headline is the closest thing to an announcement).
  - Privacy mode is treated as an accessibility-adjacent requirement: all axis/tooltip/center labels become dots rather than hiding the chart.
- **Performance**:
  - **Thinning exists in exactly one place**: the performance chart's `thinPoints` (step `ceil(n/160)`, always keeping the last point), mobile path only; desktop draws every daily point; no LTTB/min-max thinning, and there are no sampling utilities in `apps/frontend/src/lib` either.
  - **Memoization**: heavy transforms are `useMemo`'d by data/period (the performance chart builds one row array + one `Map` per series rather than scanning per day; net worth, income, spending, and Sankey build the same way).
  - **Recharts workarounds**: `noVerticalGridPoints` prevents per-label measurement on the first render (1300 points once took about 1 second); explicit `ticks` + `interval={0}` everywhere prevent irregular auto-thinning; 18 `isAnimationActive={false}` sites; Sankey disables motion under reduced motion.
  - **Canvas probing**: Sankey label widths and treemap/explorer contrast resolution are both cached (`useTextMeasure` memo map, a palette snapshot keyed by theme attributes), recomputed only when the theme/mode changes.
  - **No virtualization**: no chart needs it; the largest lists (treemap tiles, Sankey nodes) are capped by top-N folding.

### 4.8 Data sources

| Series shape | Producer | Consumer |
|---|---|---|
| `ReturnData[] {date, value}` | `performance-chart-series.ts`'s `comparablePerformanceChartData` (intersects by date so comparison starts where all lines have data) | Performance chart |
| `HistoryChartData {date,totalValue,netContribution,currency,isUnavailable}` | Dashboard maps `valuationHistory`, account page `chartData`, net worth `parseHistory` | History chart, net worth chart |
| `{timestamp,totalValue,currency,activities[]}` | `asset-history-card.tsx`'s `buildChartActivityData` joins quotes and activity search results by date key | Quote history |
| Monthly amounts + previous period + per-account `byMonth` | Income page period summary | Income history |
| `MonthBucket[]` | `useSpendingReport` | Budget line, spending comparison, sparklines, Sankey, net cash flow card, orphaned cash-flow chart |
| `ComparisonChartRow` | `lib/chart-comparison.ts`'s `comparisonBuckets` (aligns day/week/month buckets by calendar position, keeping the 31st that does not exist in the other month) | Spending comparison bars |
| `MoneyFlowGraph {nodes,links,totals}` | `lib/money-flow.ts`'s `buildMoneyFlowGraph` (synthesizes Refunds inflows and Left over/Shortfall so every column balances; <1% leaves fold into "+N more"; `focusMoneyFlowGraph` zooms into a single category's subcategories) | Sankey |
| `CategorySparklineRow` | `what-changed-stage.tsx:496`'s `buildSparklineRows` (sorted by `\|Δ\|`) | What changed sparkline grid |
| `ChartPoint {age, portfolio, target, withdrawal, ...}` | backend trajectory | Retirement chart |
| `CoverageProjectionPoint` | backend coverage projection | Coverage chart |
| `MonteCarloChartPoint` | backend Monte Carlo | Fan chart |
| `SorrScenario {label, portfolioPath[]}` | SORR stress run | Scenario line chart |
| `SaveUpProjectionPointDTO` | `crates/core/src/planning/save_up.rs` (band = ±2% return) | Save-up projection |
| `BudgetSnapshot.computed` | budget API | Budget line, rings, goal rails |

Two notable consequences: intersecting the performance chart by date means **comparison lines do not necessarily start at the selected range's start**; end labels appear only when the last drawn value matches the page's Return headline within 5e-5. The history chart takes `isUnavailable` per point rather than flagging the whole series, so an unknown valuation produces a gap within the line rather than dropping the whole range.

### 4.9 Empty states, loading, errors

| Pattern | Implementation |
|---|---|
| Returns `null` | Net worth chart, history chart, category trend, retirement chart (`data.length<2`) — the page supplies the placeholder, avoiding a chart card with empty axes |
| Card skeleton matching chart size | Composition (`h-125`), income history, drillable (`h-30 w-30` ring), budget rings, sparkline grid (8 cards), net cash flow, When you spend, Sankey (`MoneyFlowSkeleton` three columns), sensitivity (25 pulsing cells) |
| `Empty` primitive (icon + title + description) | Income history, composition, spending "where the money went", performance, drillable donuts |
| Inline guidance action | Budget line `target<=0` → "Set budget" link; spending ring → "No budget/set one" |
| Error with retry | Performance (`AlertFeedback` + reload), spending comparison previous period (`role="alert"` + retry), events (`EventsErrorCard`), Risk Lab Monte Carlo error text |
| Numeric placeholders | `••••`/`••` when privacy is on; `N/A` for a missing starting value; `—` for empty tooltip rows |

### 4.10 Orphaned/dead-code charts

Confirmed by a repo-wide search of file names and export names to have no importers:

| File | Export | Note |
|---|---|---|
| `reports/cashflow-area-chart.tsx:37` | `CashflowAreaChart` | R `ComposedChart`, income/spending gradient areas + net line, top legend, custom tooltip, skeleton. Fully implemented but never mounted |
| `reports/cashflow-diverging-bars.tsx:53` | `CashflowDivergingBars` | `stackOffset="sign"`, income up, spending down, net line, zero line, trims leading empty months |
| `reports/day-of-week-chart.tsx:42` | `DayOfWeekChart` | R `BarChart`, Y hidden, `Cell` opacity scaled by peak, footer with min/max |
| `reports/spending-rhythm-heatmap.tsx:34` | `SpendingRhythmHeatmap` | 12×7 DOM heatmap, `title` tooltip, footer with the heaviest day |
| `reports/category-sparkline-grid.tsx:50` | `CategorySparklineGrid` | R sparkline cards + ±% chips + links |
| `reports/budget-vs-actual-bars.tsx:66` | `BudgetVsActualBars` | Row layout + progress bars + status pills + summary counts |
| `reports/overall-budget-meter.tsx:27` | `OverallBudgetMeter` | Period-scaled budget table + hatched overspend |
| `reports/hero-strip.tsx:53,206,366` | `PeriodSummaryHero`, `BudgetStatusHero`, `CashflowHero` | Half-ring/pace-marker heroes |
| `packages/ui/src/components/ui/budget-gauge.tsx` | `BudgetProgressRing`, `BudgetGaugeCard`, `BudgetGauge` | Exported from the barrel, zero consumers |
| `components/chart-tooltip-content.test.tsx` | — | Leftover test for a deleted component |

That is, the spending module shipped **two complete but unused cash-flow chart families** (area vs diverging bars) and an unused ring-gauge primitive. Any per-file grep-based "chart count" will overestimate the actual UI.

---

## 5. Observations and risks

### 5.1 Architecture

1. **Two hosts + one core** is the most solid part of this codebase: calculations are pulled into a pure core with no I/O, and hosts only handle UI events, authentication, and scheduling; the "honest degradation" principle (missing inputs produce typed states and diagnostics, never silently zeroing or silently using an FX rate of 1) is explicitly written into the engine docs.
2. **Adapters switch at compile time** (Vite alias on `BUILD_TARGET`), meaning desktop and Web run exactly the same business code, but any adapter interface drift will only surface under the other build target; the TypeScript side relies on `adapters/index.ts` defaulting to the Tauri fallback.
3. **292 REST routes / 379 Tauri commands** indicate a very broad capability surface; the cost is maintaining dual endpoints, and some capabilities (such as database restore) behave differently on the two sides (on the server it is an offline command with no runtime replacement).

### 5.2 Product

1. **Performance semantics remain the steepest learning curve in the whole app**: four return methods (TWR / IRR / Value Return / Price Return) + "return by coverage" + a list of rejection cases, explained in the UI through copy and disabled states; historically there was the problem of "dollar P&L and percentage return on the same card coming from different concepts" (that design doc is superseded, but its problem statement is still worth reading).
2. **The boundary between Holdings mode and Transactions mode** is clearly communicated on the onboarding page, which is good design; but mixed ranges (some accounts snapshot, some accounts ledger) are still the most confusing part for users, and the `isValuationComplete` / `valueStatus` state machine is the main line of defense.
3. **Rebalancing is strictly limited to "the user's own targets + the user's own chosen rules"**, and the code states it never ranks or picks securities; this is the right trade-off for compliance and trust, and it also means it will not answer "what to buy".
4. **Connect is the only paid point**, with the client open source and the cloud closed source; without it, manual tracking and CSV import are free forever, and this boundary is consistent between the product and the code.

### 5.3 UI

1. **The theme token contract** (themes only change tokens, never write rules) is the most valuable constraint in this design system: 8 themes can coexist without polluting each other, and the consumer's classes always win.
2. **`design-ratchet` freezes 343 raw color sites**, showing that "tokenization" is not finished; it is a useful anti-regression gate, but not proof of cleanliness.
3. **Design-system tests (visual, axe, RTL, touch, safe areas) all run on demand**, and CI only runs the ratchet and `themes:check`; this is the biggest current gap in UI quality assurance.
4. **Accessibility is polarized**: the Sankey, treemap tiles, milestones, and donuts achieve keyboard reachability + semantics, while all value-history charts have only hover as a channel and no table fallback.
5. **Scattered inconsistencies**: two scrub-haptic implementations, two mobile viewport checks, three privacy placeholders (`••`/`••••`/`***`), 14 separately written tooltips, and hard-coded `hsl()` in Goals/Risk Lab that bypasses the theme (so those charts keep fixed colors across all 8 themes).

### 5.4 Charts

1. **High design-language consistency**: line-style semantics (target `6 4`, net contribution `5 5`, pace `3 3`, forecast `4 4`), the hidden-axis value-history family, period-adjusted domains, and role-based gain/loss all read as one system rather than a patchwork.
2. **Only one thinning site**, and only on the mobile path; the desktop performance chart draws every daily point, and long periods (ALL, thousands of points) rely on `noVerticalGridPoints` and explicit ticks to hold up the first render.
3. **No zoom/brush**: apart from the Sankey's semantic drill-down and the donut drill-down, there is no brush/zoom at all; series visibility is toggled through a table outside the chart or badges rather than an in-chart legend.
4. **Chart accessibility is the biggest technical debt**: of the 44 visualization surfaces, only about 6 (Sankey, spending treemap tiles, retirement milestones, holdings donut, allocation strip, loan timeline) have full keyboard/screen-reader support; the rest have hover only.

---

## 6. Evidence and limitations

- All conclusions in this report come from the source code and in-repo docs at that commit; line numbers correspond to `348ab5dc`, and later commits may shift them.
- The app was not run (no Rust toolchain on this machine, pnpm dependencies not installed), so **no browser testing was done**: how the layout behaves in a real viewport, animation timing, haptic feedback, and the visual result of theme switching are all inferred from source. Any description of "how it looks" is based on CSS/component implementation, with no pixel-level verification.
- `docs/features/performance-semantics-design.md`, `docs/features/allocations/rebalance-algorithm.md`, and `sota-target-model-spec.md` are all marked as historical/superseded by the docs themselves or the code; this report notes that when citing them and treats the code as authoritative.
- The brand and marketing descriptions in `README.md` (such as "30+ brokers" and "11 languages") were cross-checked against the code (`crates/connect`, `i18n/locales.ts`) and are consistent.
- Chart count methodology: the 44 actual drawn visualization surfaces include hand-written SVG/DOM rings, bars, heatmaps, timelines, and table heatmaps, and **do not** include purely static diagrams (such as the Connect device→cloud→broker flow chart) or purely decorative progress bars; counting only files that render Recharts gives 26 (24 in `apps/frontend`, 2 in `packages/ui`).
- Design-system component counts are by file (68 `ui/`, 8 `common/`, 13 `data-grid/`, 10 `financial/`), of which `components/ui/index.ts` is a 0-byte leftover file.
