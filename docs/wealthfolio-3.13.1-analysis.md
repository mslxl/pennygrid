# Wealthfolio 3.13.1 全量分析报告：功能、UI、Chart

> 目标仓库：https://github.com/wealthfolio/wealthfolio
> 分析提交：`348ab5dc85da45c5ffb4e8800749d67bb0bdf0c7`（2026-11-20，版本 3.13.1，AGPL-3.0）
> 证据来源：只读克隆 `/tmp/wealthfolio-src`（`README.md`、`ROADMAP.md`、`docs/**`、`apps/frontend/src/**`、`packages/**`、`crates/**`、`apps/server/src/**`、`apps/tauri/src/**`、`e2e/**`）
> 分析方式：纯静态源码与文档分析。凡无法从源码确认的点标注 **unverified**；设计文档与代码冲突时同时列出并注明哪一方被文档自身标记为「已废弃」。

---

## 1. 概览

### 1.1 产品定位

「开源的、私有的投资组合追踪器 —— 投资、净资产、支出与模拟。Local-first：数据留在你的设备上。」（`README.md:12-13`）

| 项目 | 值 | 证据 |
|---|---|---|
| 版本 | 3.13.1（三处一致） | `package.json:4`、`Cargo.toml:10`、`apps/tauri/tauri.conf.json:44` |
| 许可证 | AGPL-3.0；品牌资产另受 `TRADEMARKS.md` 约束 | `LICENSE:1`、`Cargo.toml:12` |
| 部署形态 | 桌面（macOS/Windows/Linux）、iOS、Android、Docker/自托管 Web | `README.md:22-30` |
| 运行时 | 两个宿主 + 一个内核：Tauri 与 Axum 共用 `crates/core` 协调器 → `crates/portfolio-engine` 纯内核 → SQLite | `docs/architecture/portfolio-engine.md:31-40` |
| 前端代码量 | `apps/frontend/src` + `packages/ui/src` 生产代码约 28.9 万行（含 656 个测试文件不计入） | `wc -l` 统计 |
| Rust 代码量 | 约 43.7 万行（不含 `tests/` 目录） | `wc -l` 统计 |
| 数据库迁移 | 59 个 | `crates/storage-sqlite/migrations/` |
| HTTP 路由 | 292 处 `.route(` 注册，36 个 API 模块 | `apps/server/src/api/*.rs` |
| Tauri 命令 | 379 个 `#[tauri::command]` | `apps/tauri/src/**` |

### 1.2 技术栈

| 层 | 选型 | 证据 |
|---|---|---|
| UI 框架 | React 19.3 + React Router 7.18 + TypeScript 6 | `apps/frontend/package.json:82,87,117` |
| 样式 | Tailwind CSS v4（CSS-first，无 `tailwind.config.js`）+ shadcn/ui 结构 + **Base UI** 原语 | `packages/ui/styles.css:1`、`packages/ui/src/components/ui/dialog.tsx:3` |
| 图表 | **Recharts 3.10.1**（唯一图表库，无 d3/nivo/visx/echarts） | `apps/frontend/package.json:89`、`pnpm-lock.yaml` |
| 表格 | TanStack Table 8.21 + TanStack Virtual 3.14 | `apps/frontend/package.json:57,58` |
| 数据层 | TanStack Query 5.106 + 适配器（Tauri IPC / REST）编译期切换 | `docs/architecture/adapters.md:44-60` |
| 表单 | react-hook-form 7.91 + Zod 4.6 | `apps/frontend/package.json:86,93` |
| 动画 | `motion` 14（`motion/react`）+ tw-animate-css | `package.json:79` |
| 桌面/移动 | Tauri 2.12 | `apps/frontend/package.json:59` |
| 后端 | Rust + Axum（Web）+ Diesel 2.2 + SQLCipher 版 SQLite | `Cargo.toml:47-53` |
| 数值格式 | `@number-flow/react`（动画数字）+ `Intl` 封装 | `package.json:47`、`packages/ui/src/lib/formatting.ts` |
| 图标 | Lucide（主）+ Phosphor（补充） | `packages/ui/src/components/ui/icons.tsx:206` |

### 1.3 Rust 工作区（13 个 crate）

| Crate | 职责 | 证据 |
|---|---|---|
| `wealthfolio-core` | 领域实体、服务、trait；持有 portfolio 协调器（计划、装载事实、持久化、通知） | `crates/core/src/lib.rs:1-33` |
| `wealthfolio-portfolio-engine` | 纯确定性计算内核：`normalize → compile → resolve_surfaces → project → value → measure`，无 I/O、时钟、锁、async | `docs/architecture/portfolio-engine.md:18-40` |
| `wealthfolio-storage-sqlite` | 唯一使用 Diesel 的 crate；迁移、连接池/写 actor、各仓储实现 | `crates/storage-sqlite/src/lib.rs:1-14` |
| `wealthfolio-spending` | 可选支出模块：分类、规则、事件、预算、分析，由 `app_settings` 开关控制 | `crates/spending/src/lib.rs:1-16` |
| `wealthfolio-ai` | AI 助手编排（rig-core）、provider 客户端、会话持久化、`import_csv` 工具 | `crates/ai/src/lib.rs:1-40` |
| `wealthfolio-agent-tools` | 与运行时无关的 agent 工具体系，被应用内助手与 MCP 共用，工具边界强制 scope | `crates/agent-tools/src/lib.rs:1-12` |
| `wealthfolio-mcp` | MCP 协议层（Streamable HTTP）、PAT、审计钩子 | `crates/wealthfolio-mcp/src/lib.rs:1-8` |
| `wealthfolio-connect` | 券商同步客户端、token 生命周期、登录后引导 | `crates/connect/src/lib.rs:1-8` |
| `wealthfolio-device-sync` | E2EE 设备同步与加密云备份（X25519 + HKDF + XChaCha20-Poly1305） | `crates/device-sync/src/crypto.rs:1-8` |
| `wealthfolio-http` | 共享 HTTP 客户端与统一 Mozilla 根证书策略 | `crates/http/src/lib.rs:1-5` |
| `wealthfolio-market-data` | 行情 provider 集成、注册表、符号解析、熔断器、限流 | `docs/architecture/market-data-quotes.md:51-78` |
| `wealthfolio-app`（`apps/tauri`） | 桌面与移动宿主：命令、IPC、菜单、更新器、密钥库、profile 生命周期 | `apps/tauri/Cargo.toml` |
| `wealthfolio-server`（`apps/server`） | Axum REST 服务：`/api/v1/*`、`/mcp`、OIDC、按 profile 的运行时 | `apps/server/src/api.rs:183-290` |

---

## 2. 功能全景

### 2.1 路由与页面

主路由表在 `apps/frontend/src/app-screen-routes.tsx:92-152`，外壳在 `routes.tsx`。两文件共 50 个 `<Route>`，含 21 个设置子页、重定向桩与动态 addon 路由。

| 路由 | 组件 | 用途 |
|---|---|---|
| `/`、`/dashboard` | `PortfolioPage` | 仪表盘：Investments / Net worth / Spending 三标签 |
| `/insights` | `PortfolioInsightsPage` | Overview / Performance / Income（+ Spending）四标签 |
| `/holdings` | `HoldingsPage` | Investments / Assets / Liabilities 三标签 |
| `/holdings/:assetId` | `AssetProfilePage` | 资产详情：Overview + History、批次表、行情历史 |
| `/activities` | `ActivityPage` | 活动列表：Investments / Spending，表格 / 可编辑网格 |
| `/activities/add` | `ActivityPage`（`initialAction`） | 转入持仓入口 |
| `/activities/manage` | `ActivityManagerPage` | 按类型新建/编辑单条活动 |
| `/activities/transfers` | `TransferReviewPage` | 转账配对审核（内部/外部） |
| `/import` | `ActivityImportPage` | CSV 导入向导（活动 + 持仓快照） |
| `/accounts/:id` | `AccountPage` | 账户详情：持仓/活动/快照 + 绩效 |
| `/income`、`/performance`、`/allocation-targets`、`/spending/insights` | 重定向 | 旧深链 → `/insights?tab=...` |
| `/health` | `HealthPage` | 数据健康中心（问题分级 + 修复入口） |
| `/assistant` | `AiAssistantPage` | AI 对话 |
| `/connect` | `ConnectPage` | 券商同步、设备、订阅、云备份 |
| `/goals`、`/goals/new`、`/goals/:goalId`、`/goals/:goalId/guide` | Goals 系列 | 目标列表 / 新建 / 详情（Overview + Risk Lab）/ 退休指南 |
| `/spending/transactions/new` | `SpendingActivityPage` | 现金/转账录入面板 |
| `/spending/budget` | `SpendingBudgetPage` | 月份预算编辑器 |
| 动态 addon 路由 | `AddonIframeRoute` | 每个已安装 addon 的 iframe 沙箱页面 |
| `/settings/*` | `SettingsLayout` | 21 个子页（见 §2.15） |
| `/onboarding`、`/auth/callback` | 独立布局 | 首次引导 / Connect OAuth 回调 |
| `*` | `NotFoundPage` | 兜底 |

### 2.2 账户

- **四种账户类型**：`SECURITIES`、`CASH`、`CREDIT_CARD`、`CRYPTOCURRENCY`（`crates/core/src/accounts/accounts_constants.rs:9-14`；前端镜像 `lib/constants.ts:48-53`）。
- **能力矩阵**：`AccountPurpose { Spending, Performance, Holdings, Income, GoalFunding, ContributionLimits, NetWorth }` 逐项声明（`accounts_constants.rs:18-84`）。信用卡仅支持支出、净资产、负债，明确不支持绩效/持仓/收入/目标出资（测试见 `:158-198`）。
- **两种追踪模式**：`TrackingMode { Transactions, Holdings, NotSet }`（`accounts_model.rs:14`）——逐笔交易 vs 手工持仓快照。
- **成本基础方法**：每账户可选 FIFO / WAC(WAVG) / LIFO / HIFO（`accounts_model.rs:27-37`）；`CanadaAcb`、`PoolingScope::Portfolio`、具体批次选择被 `ensure_supported_for_calculation` 明确拒绝（`:206-229`），与路线图「未发布」一致。
- **贷款/按揭不是账户类型**，而是 `LIABILITY` 资产（`assets_model.rs:29-40`），有独立摊销引擎 `crates/core/src/assets/loan.rs`（等额本息、月供或 14 天、期限变更、额外还款、确认余额；不含托管、保险、罚息、循环信贷，见 `docs/architecture/loans.md:10-22`）。
- **替代资产种类**：`PROPERTY`、`VEHICLE`、`COLLECTIBLE`、`PRECIOUS_METAL`、`PRIVATE_EQUITY`、`LIABILITY`、`OTHER`（`constants.ts:180-198`）。
- **账户详情页**：头部信息、指标卡、持仓、快照历史、现金余额对话框、绩效网格、缴款额度卡、价值图（`pages/account/account-page.tsx`）。

### 2.3 活动（Activities）

- **14 种规范类型**（封闭集合）：BUY、SELL、SPLIT、DEPOSIT、WITHDRAWAL、TRANSFER_IN、TRANSFER_OUT、DIVIDEND、INTEREST、CREDIT、FEE、TAX、ADJUSTMENT、UNKNOWN。逐项现金/持仓/成本基础/净投入影响见 `docs/activities/activity-types.md:45-63`。
- **14 种子类型**：DRIP、STAKING_REWARD、DIVIDEND_IN_KIND、BONUS、REBATE、REFUND、REIMBURSEMENT、OPTION_EXPIRY、RETURN_OF_CAPITAL、NOTIONAL_DISTRIBUTION、CONVERSION_OUT/IN、POSITION_OPEN/CLOSE（`activities_constants.rs:205-260`）。DRIP/质押/实物股息会编译成「收入 + 买入」两条腿；换算是共享 `sourceGroupId` 的两条 ADJUSTMENT。
- **3.8 起的「final cash」契约**：`amount` 是含费税的最终现金额，运行时不再推导或二次扣减（`activity-types.md:19-40`）。
- **状态**：`POSTED | PENDING | DRAFT | VOID`，只有 POSTED 参与计算（`:302-311`）；`needs_review` 与状态正交。
- **类型覆盖**：`activity_type_override` 修正分类且保留原始值（`:313-324`）。
- **录入界面**：`activity-form.tsx` + 按类型渲染器 + 移动端表单 + 类型选择器（含合成项 `TRANSFER`、`CONVERSION`）。
- **批量编辑**：`activity-data-grid/` 内联编辑网格，行选择、脏状态、保存全部、列显示开关（15 列）、双行选中可链接/解链转账。
- **转账审核**：`TransferReviewPage` 扫描未链接转账，按流水顺序成对匹配，可转为内部转账、标记外部、链接配对。
- **改完即重算**：11 种 `DomainEvent`（价格历史、活动变更、拆股、持仓快照、账户、资产创建/更新、分类变更、资产合并、追踪模式变更、设备同步拉取完成）驱动重算；Web 端以 SSE 暴露 `/api/v1/events/stream`，服务端 1 秒去抖后触发组合重算、资产补全与券商同步（`crates/core/src/events/domain_event.rs:15-90`、`apps/server/src/domain_events/mod.rs:1-12`、`api/portfolio.rs:90`）。

### 2.4 CSV 导入

- **五步向导**：`upload → mapping → assets → review → import`（`pages/activity/import/activity-import-page.tsx:338-344`）。
- **15 个可映射字段**：date、account、activityType、symbol、isin、quantity、unitPrice、amount、currency、fee、tax、comment、fxRate、subtype、instrumentType（`constants.ts:234-250`）；必填集为 date/activityType/symbol/quantity/unitPrice，信用卡场景收窄为 date/activityType/amount（`utils/activity-import-profile.ts:119-131`）。
- **日期格式**：自动识别 + YYYY-MM-DD / DD/MM/YYYY / MM/DD/YYYY / DD.MM.YYYY / DD-MM-YYYY。
- **辅助能力**：数值格式识别、活动类型映射、ISIN→资产回退、账户匹配、幂等去重、逐行校验、行内修正/跳过。
- **导入模板**：`ImportTemplateData { scope, kind, fieldMappings, activityMappings, symbolMappings, accountMappings, symbolMappingMeta }`，可保存并复用列映射、活动类型映射、账户映射与 symbol 覆盖（覆盖项含 exchangeMic、quoteCcy、instrumentType、quoteMode、providerId、providerSymbol）（`lib/types.ts:550-570`、`adapters/shared/activities.ts:367-390`）。映射步骤有 `template-picker.tsx`，每个账户还记住上次的 `getAccountImportMapping`。
- **服务端**：`crates/core/src/activities/csv_parser.rs`；端点 `activities/import/{parse,assets/preview,check,import}`。
- **另有 AI 路径**：见 §2.11。

### 2.5 持仓、资产与行情

- **持仓模型**：`HoldingType { Cash, Security, AlternativeAsset }`，`Holding` 含 `is_closed`、`instrument`、`asset_kind`、`quantity`、`market_value`、`cost_basis`、`unrealized_gain(_pct)`、`realized_gain(_pct)`（`holdings_model.rs:16-159`）。
- **资产模型**：`AssetKind`、`InstrumentType { Equity, Crypto, Fx, Option, Metal, Bond }`、`QuoteMode { Market, Manual }`（`assets_model.rs:29-64`）。
- **资产详情页**：可编辑 ticker 头像/logo、详情卡、编辑面板、带活动标记的历史图、批次表、行情历史网格（工具栏 + provider 历史重置 + 刷新行情确认）、关联负债卡、账户持仓/快照、Overview + History 标签。
- **证券管理**：`/settings/securities` 列表 + 新建证券 + 批量刷新/更新行情 + 移动端表格。
- **资产 logo**：仓库自带 3528 个 ticker logo（含 crypto 子目录），可按资产上传自定义 logo（拖拽、规范化、尺寸/格式错误反馈），存在 `asset_logos` 表并随设备同步；自定义 logo 索引通过 `AssetLogoRegistrySync` 喂给同步渲染的 `TickerAvatar`（`public/ticker-logos/`、`migrations/2026-09-02-000001_asset_logos/up.sql`、`components/asset-logo/*`、`lib/normalize-logo-image.ts`）。
- **分类编辑**：资产分类有单选/多选两种编辑面板与分类 Sheet，支出/收入类别用树形编辑器（`components/classification/*`、`pages/settings/taxonomies/`）。
- **期权是一等资产**：`OptionSpec { underlying_asset_id, expiration, right(CALL/PUT), strike, multiplier, occ_symbol }`（`assets_model.rs:147-154`）；OCC 符号解析与格式化在 `lib/occ-symbol.ts`；合约乘数默认 100、mini 期权 10，可用 `metadata.contractMultiplier` 覆盖；`OPTION_EXPIRY` 子类型只对合约入账，健康检查会列出「到期日挂在标的上而非合约上」的行并给出迁移动作（`health/checks/option_expiry.rs:1-30`）；`ShortabilityPolicy` 允许期权负批次，股票需要显式做空意图（`snapshot/shortability_policy.rs`）。
- **债券**：`BondSpec { treasury_type, maturity_date, coupon_rate, face_value, coupon_frequency, isin }`；票息频率 ANNUAL/SEMI_ANNUAL/QUARTERLY/ZERO；`US_TREASURY_CALC` 按国债收益率曲线定价；债券报价按面值分数存储，百分比报价需显式 `contractMultiplier`（`assets_model.rs:159-237`、`pages/asset/asset-bond-spec.ts`）。
- **交易所目录**：ISO 10383 全量 MIC 快照 + `exchanges.json` 的 provider 路由规则；资产表单有 MIC 字段，缺失路由只阻止自动请求、不会猜交易所（`docs/architecture/exchange-catalog.md`）。
- **拆股**：SPLIT 的 `amount` 即比例；同一天多行视为一次拆股，最权威行胜出；任一账户记录的拆股会作用于所有持有该资产的账户，历史快照按后续拆股重算（`docs/architecture/portfolio-engine-rules.md:41-60`）。
- **收入**：DIVIDEND / INTEREST 增加现金、不改持仓；子类型可编译为「收入 + 买入」。收入页有 ALL/YTD/LAST_YEAR、同比、累计收入图、月均、来源饼图、币种饼图、未换算币种提示。
- **负现金审计**：账户页找出首次为负的估值点，定位「跨零」的那条活动，通过 `CashAuditCallout` 在活动日期面板列出当日流水并标注是否已能解释负值（`pages/account/cash-audit.ts`、`activity/components/activity-date-list.tsx:398`）。
- **手工快照与现金余额**：`HoldingsEditMode` 可按日期录入/编辑持仓与多币种现金余额，账户页有 snapshots 标签；现金余额另有逐币种编辑对话框（`pages/holdings/components/holdings-edit-mode.tsx`、`pages/account/account-snapshot-history.tsx`、`cash-balance-dialog.tsx`）。

### 2.6 绩效

- **返回方法**：`ReturnMethod { TimeWeighted, ValueReturn, SymbolPriceBased, NotApplicable }`；`PerformanceReturns { twr, annualized_twr, irr, annualized_irr, value_return, annualized_value_return }`，引擎另加 `volatility`、`max_drawdown`（`crates/portfolio-engine/src/model/performance.rs:53-103`）。
- **语义**：TWR 按日估值链式连接，区分 fatal/benign/pre-chain 日；IRR 用二分法并年化；在「只有 symbol」「只有 holdings」「点数 < 2」「流量未知/不足」「无符号变化」「求解不收敛」「混合 transactions+holdings」等情形下 IR 会被拒绝并给出原因（`performance.rs:320-358`）。
- **基准**：预设美股（S&P 500、Nasdaq 100、Russell 2000、Dow）、欧洲（FTSE 100、EURO STOXX 50、DAX、CAC 40、IBEX 35、AEX、OMX），支持任意 ticker 搜索（`components/benchmark-symbol-selector.tsx:18-45`）。
- **周期**：`1D 1W 1M 3M 6M YTD 1Y 5Y ALL` + 绩效页自定义区间。
- **注意**：`docs/features/performance-semantics-design.md` 已被其自身横幅标记 **superseded (2026-09-02)**，计算管线换成 `crates/portfolio-engine` + `crates/core/src/portfolio/coordinator/`；该文档仍可读作问题陈述。

### 2.7 Insights（洞察）

`pages/insights/portfolio-insights.tsx:70-125` 用 `SwipablePage` 组织四个视图：

- **Overview**：可拖拽缩放的 15 组件网格（见 §2.8），含账户范围选择器与「自定义」入口。
- **Performance**：指标选择器、对比序列、排除项提示、空状态。
- **Income**：收入总览与图表。
- **Spending**：仅在支出模块启用时出现。

### 2.8 仪表盘与自定义网格

- **Dashboard 是固定布局**，不是网格：余额头部（隐私开关 + 健康指示）、区间盈亏、价值/净投入历史图、两栏 `AccountsSummary` + `TopHoldings` + `SavingGoals`（`pages/dashboard/dashboard-content.tsx:196-440`）。区间跨度启发式调参见 `:46-80`。
- **可自定义网格在 Insights → Overview**：`react-grid-layout` 2.3.0，断点 1100/700/0，列数 12/6/2，行高 1，拖拽手柄 `.insights-drag-handle`，东侧缩放，隐藏组件面板，重置（`insights-dashboard.tsx:42-60,359-505`）。
- **15 个组件 ID**：`value, cash, invested, bookCost, pnl, accounts, classes, regions, sectors, composition, targets, breakdown, movers, concentration, holdings`（`insights-layout.ts:3-20`），其中 5 个摘要组件共享首行（`:29-35`）。
- **持久化**：布局存 settings 的 `insights_overview_layout`，版本 7，含 v6/previous/legacy 迁移（`crates/core/src/settings/settings_model.rs:58-60`；`insights-layout.ts:23-40`）。

### 2.9 净资产

- **位置**：Dashboard 的 `net-worth` 标签，非独立路由（`pages/dashboard/portfolio-page.tsx:157`）。
- **模型**：`NetWorthHistoryPoint` 含 `portfolio_value`、`alternative_assets_value`、`total_liabilities`、`total_assets`、`net_worth`、`net_contribution`、按类别/负债 id 的 `breakdown`、`value_status`、`missing_fx`（`net_worth_model.rs:15-65`）；`net_worth = assets.total - liabilities.total`（`net_worth_service.rs:925-947`）。
- **UI**：主图、资产/负债/净资产拆解表（带 New 标记）、类别详情抽屉（含趋势图）、Momentum 卡（等于上一等长窗口对比）、Velocity 卡（trailing-year 倍数）、构成条、Needs attention 列表（缺失汇率、估值陈旧、负债/房产未关联）。

### 2.10 目标与规划

- **类型**：`retirement | education | wedding | home | car | custom_save_up`（`lib/types.ts:1098`）。
- **页面**：列表（Saved/Target/Overall/On-track 汇总 + 卡片网格 + 归档折叠）、新建、详情（overview / risk-lab 标签）、国家感知的退休指南（`/goals/:goalId/guide`，国家由时区推断）。
- **Save-up 规划**：月度缺口/缓冲、投影 vs 目标、里程碑（25/50/75/100%）。
- **退休/FIRE 规划**：出生年月、退休年龄、时间跨度、月供、退休支出、退休收入（养老金/兼职/年金）、收益/费率/波动/通胀/税假设、账户份额、投影图、覆盖率图、快照表。
- **Risk Lab**：压力情景「Base case」「Crash Year 1 (-30%)」「Crash Year 5 (-30%)」「Double Crash」「Lost Decade」「After-fee return」，含 Monte Carlo 扇形图、SORR 情景对比、敏感性矩阵。

### 2.11 AI 助手与 MCP

- **六个 AI provider**（`crates/ai/src/ai_providers.json`）：Ollama（local，默认 `gemma4:e4b`）、Groq、Google AI、Anthropic、OpenAI、OpenRouter。每个条目带连接字段、模型能力（tools/thinking/vision）、默认与标题模型、文档链接与调参。
- **流式对话**：桌面走 Tauri IPC channel，Web 走 NDJSON `POST /api/v1/ai/chat/stream`；`ChatService` 有 LRU 线程缓存、后台批量持久化（500ms 或 10 条）、工具注册表（`docs/architecture/ai-assistant-architecture.md:38-100`）。
- **UI**：线程列表（置顶/搜索）、模型/provider 选择、thinking 开关、推理块、Markdown、附件、粘贴 CSV 识别，以及按工具的专用结果卡（持仓、绩效、估值、配置、记账、导入、分类建议、支出汇总等）。
- **MCP / Agent Access**：桌面只在 `127.0.0.1` 绑定，Web 挂 `/mcp`；17 个 scope、3 层工具目录（读 16 / 草稿建议 5 / 仅 MCP 的提交 5，另有分类规则、导入、转账链接、行情导入、活动更新、交易分类、资产行情、组合搭建等分组，共 85 个工具构造）（`crates/agent-tools/src/scope.rs:14-31`、`tools/mod.rs:194-380`）。
- **边界**：没有 `apps/cli`，stdio 桥接为延期项；MCP 明确不支持直连 `--db`、原始 SQL、密钥/addon/备份/更新器/配对工具、移动端本地 MCP（`docs/architecture/cli-mcp-agent-access.md:33-82`）。

### 2.12 Wealthfolio Connect（可选订阅）

- **开源边界**：客户端全在仓库内（`crates/connect`、`crates/device-sync`）；云服务在私有仓库 `wealthfolio-cloud`（`docs/architecture/connect-transfers-and-cloud-backups.md:7-10`）。Connect 在构建时需 `CONNECT_AUTH_URL` + `CONNECT_AUTH_PUBLISHABLE_KEY` 才启用。
- **券商同步**：30+ 机构、只读；桌面启动时同步一次，Web 服务每 4 小时调度（明确「不可用户配置，防滥用」），另有手动同步；需 active/trialing/past-due 订阅且非 basic 套餐。
- **设备同步 E2EE**：32 字节根密钥、HKDF-SHA256 派生 DEK、X25519 ECDH、XChaCha20-Poly1305（24 字节 nonce）、配对码/SAS；enrollment 结果为 `Bootstrap`/`Pair`/`Ready`。
- **云备份**：保存恢复码后按 profile 显式开启；约每 24 小时一次，含行情、手工价格、偏好与 addon 数据；gzip 3；上传描述符含 `x-amz-checksum-sha256` 并在完成时 HEAD 复核。
- **同步结果可见**：Connect 页有 import runs 列表，状态 `RUNNING / APPLIED / NEEDS_REVIEW / FAILED / CANCELLED`，可折叠查看失败原因；另有同步历史（无限滚动）、订阅套餐卡（月付/年付）与「发现新账户」弹窗（`components/import-runs-list.tsx`、`sync-history.tsx`、`subscription-plans.tsx`、`new-accounts-found-modal.tsx`）。

### 2.13 Addons

- **模型**：TypeScript 模块 + `AddonContext`；`manifest.json` 的 `contributes.routes`/`links` 让导航无需启动 addon 代码即可渲染（`docs/addons/addons-overview.md:38-100`）。
- **权限**：20 个类别、带风险等级与「声明 vs 静态检测」比对（`packages/addon-sdk/src/permissions.ts:57-256`）；三阶段执行（静态分析、校验、运行时 scope）。
- **商店**：远端目录 `https://wealthfolio.app/api/addons`，含列表、下载、按 id 更新、评分。
- **沙箱**：iframe 沙箱，独立 CSP（`default-src 'none'`，无 `connect-src`，禁止 framing）（`apps/server/src/api.rs:90,126`）。
- **SDK/工具**：`@wealthfolio/addon-sdk`、`@wealthfolio/addon-dev-tools`（`addon:create`）。

### 2.14 多组合、分类体系、缴款额度

- **Portfolio** 只是账户的具名报表范围，不是账户组（`docs/features/allocations/portfolio-views-design.md:22-50`）；`Portfolio { id, name, description, sort_order }` + `account_ids`。
- **9 个系统分类体系**：`instrument_type`、`asset_classes`、`industries_gics`、`regions`、`risk_category`、`custom_groups`、`spending_categories`、`income_sources`、`savings_categories`；其中 4 个因类别属于用户数据而标记为可同步。
- **缴款额度**：`ContributionLimit { group_name, contribution_year, limit_amount, account_ids, start_date, end_date, is_recurring }`，详情页展示计算、逐账户活动、逐条排除开关。

### 2.15 设置页（21 个子页）

侧栏分组：Preferences / Finance / Data / Connections / Extensions / About（`pages/settings/settings-layout.tsx:19-146`）。

| 页面 | 内容 |
|---|---|
| General | 基础货币、语言 + 格式区域、汇率管理、数据库加密、自动更新（桌面）、默认收益指标（`twr \| irr \| valueReturn`） |
| Appearance | 明暗/跟随系统、8 套主题、字体（sans/serif/mono）、文字大小、涨跌配色、导航样式（侧栏/悬浮栏）、macOS 菜单栏 |
| Accounts / Portfolios | 账户与组合的增删改、归档、Connect 关联 / 组合成员 |
| Contribution limits（+ 详情） | 额度列表与投影年份、逐账户明细、活动排除 |
| Spending（+ Categories/Events/Rules/Setup） | 模块开关与来源账户、三套类别树（支出/收入/储蓄）、事件与事件类型、规则、预算设置 |
| Market data（+ Import） | 内建 provider 启用/优先级/API key/能力、provider 目录、自定义 provider、CSV 价格导入 |
| Securities | 资产列表与批量操作 |
| Classifications | 资产分类体系树编辑 |
| Wealthfolio Connect | Connect 配置 |
| AI providers | 每 provider 的 key/URL/模型/调参 |
| AI agent access | MCP 模块 + 服务端信息 + PAT 表 + 审计日志（移动端隐藏） |
| Addons | 已安装、商店、更新、评分、权限对话框 |
| About | 版本与致谢 |

### 2.16 支出模块细节

首版对支出只写到「交易 / 类别 / 规则 / 预算 / 事件 / 洞察」六块，粒度不够。补全如下：

- **种子数据**：迁移 `2026-05-25-000001_spending_module` 一次性写入 76 条类别——支出 52 条（14 个顶级组：Housing、Groceries、Food & Dining、Transportation、Shopping、Entertainment、Health & Wellness、Bills & Utilities、Personal Care、Education、Travel、Gifts & Donations、Fees & Charges、Other Expenses，其余为子类）、收入来源 17 条（4 个顶级）、储蓄类别 7 条；每条带 name/key/color/icon/sort_order，key 供 i18n 本地化。
- **事件类型**：7 个种子类型（Travel、Holiday、Business、Education、Medical、Special Occasion、Other），各有固定 slug 与颜色，用户可新增自己的类型。
- **活动拆分**：`ActivitySplit { activity_id, taxonomy_id, category_id, amount, note, sort_order }` 把一笔交易按类别拆成多段金额；拆分有 `SplitReviewState` 临时审阅态，预览与提交之间财务或分配被改动会使提案失效（`crates/spending/src/activity_splits/model.rs:1-40`）。
- **类别排除**：`spending.excluded_category_ids` 存原始类别 id，活动只要落在该类别或其任一后代上就被排除；洞察、月报、预算、事件汇总都从同一个 `split_spending_allocations` 派生纳入/排除，保证总额、分类明细与日序列互相一致（`category_exclusions.rs:1-12`）。
- **分类规则**：`CategorizationRule { pattern, match_type(contains/starts_with/exact/regex), taxonomy_id, category_id, activity_type, amount_op(eq/gt/gte/lt/lte/between), amount_value(+value2), priority, is_global, account_id, preset_id/preset_rule_key/preset_version/preset_modified }`。预设规则带版本与「已修改」标记，升级时提示「保留你的 / 采用新版」；规则按 `priority DESC, created_at ASC, id ASC` 排序，可对已分类数据重跑（`categorization_rules/model.rs:76-101`、迁移索引 `:153-156`、`presets.rs`）。
- **预算**：`BudgetGroup`（含 `is_system`）+ `BudgetGroupAssignment` + `BudgetTarget { period_key, target_type(category/group_buffer), taxonomy_id, category_id, group_id, amount }`；快照 `BudgetSnapshot { state, computed }`，computed 内有 `group_rows`、`ungrouped_rows`、`income_rows`、`totals`、`fx_as_of` 与 `calculation_quality`；支持 rollover 设置（`budget/model.rs:6-16,125-151,275-301`）。
- **汇率质量**：`CalculationQuality { missing_fx_transactions, missing_fx_currencies }` 随洞察与预算快照返回，UI 用它提示「有 N 笔未换算」（`fx.rs:60-75`）。
- **事件标签**：`ActivityEvent` 是活动与事件的 1:1 侧表，刻意不放进核心 activities 表，保持组合表只存通用字段（`activity_events/mod.rs:1-10`）。
- **三阶段洞察**：Where I am / What changed / When & where；周期 `1W MTD LAST_MONTH 3M 6M YTD 1Y`，对比模式 `Prior / YearOverYear`，默认 MTD + Prior。
- **设置页四块**：Sources（模块开关 + 参与账户 + 导入 CSV 入口）、Budgets、Taxonomy（类别/收入/储蓄三棵树）、Automation（规则）。

### 2.17 隐私与安全

- **Profiles + App Lock**：每个 profile 有独立 UUID、名称、头像、数据库、密钥命名空间与服务上下文；注册表存密码/恢复/Connect 绑定（`docs/architecture/multi-profile-and-app-lock.md`）。
- **可选数据库加密**：SQLCipher；原生端随机 32 字节密钥存 OS 凭据库，服务端由主密钥 HKDF 派生；`WF_DB_REQUIRE_ENCRYPTION` 只决定策略，不转换既有文件（`db encrypt` / `db decrypt` 离线执行）。
- **三种备份概念**：静态加密、数据库本地快照、带密码的可移植导出；恢复保留目标端加密策略。
- **设备配对**：一端显示二维码，另一端用相机扫码（`@tauri-apps/plugin-barcode-scanner`），随后 SAS 校验、等待对方确认、结果页；恢复码另有独立对话框，恢复过程有单独的操作视图（`features/devices-sync/components/pairing-flow/*`、`recovery-dialog.tsx`、`restore-operation-view.tsx`）。
- **凭据存储**：统一 `SecretStore`，原生后端为 macOS Keychain / iOS Keychain / Android Keystore / Windows Credential Manager / Linux Secret Service，无明文回退；浏览器构建走服务端加密 vault。
- **Web 认证**：Argon2id 密码哈希（`WF_AUTH_PASSWORD_HASH` 填 PHC 串，形如 `$argon2id$v=19$...`）或可选 OIDC SSO（Authorization Code + PKCE、RP-initiated logout、可配置私有 CA）（`apps/server/src/auth.rs:4-6,187-220`、`apps/server/src/oidc.rs`）。
- **其他**：余额隐私开关、按 profile 命名空间的 localStorage、HTML lockdown（禁用右键与复制/剪切/全选/打印）、严格 CSP。

### 2.18 行情 provider 与同步

- **11 个 provider ID**：`YAHOO`、`ALPHA_VANTAGE`、`MARKETDATA_APP`、`METAL_PRICE_API`、`FINNHUB`、`OPENFIGI`、`US_TREASURY_CALC`、`BOERSE_FRANKFURT`、`AMFI`、`MOEX`、`CUSTOM_SCRAPER`（`crates/core/src/quotes/constants.rs:28-40`）；另有 `MANUAL`、`CALCULATED`、`BROKER` 三种数据来源。
- **选择与容错**：能力过滤 → 熔断器状态（closed/open/half-open）→ 偏好 provider → 用户优先级 → 默认，逐个尝试并做符号解析、限流、重试/回退（`docs/architecture/market-data-quotes.md:150-200`）。
- **同步常量**：新符号拉 5 年（1825 天）、平仓后 30 天停止、首个活动前 45 天缓冲、回填安全边际 7 天、最小回看 5 天、补洞回看 14 天、重叠 5 天纠正 provider 修订、连续 10 次失败跳过（`constants.rs:42-70`）。

### 2.19 健康中心

- **六类检查**：`PriceStaleness`、`FxIntegrity`、`Classification`、`DataConsistency`、`AccountConfiguration`、`SettingsConfiguration`（`crates/core/src/health/model.rs:62-75`），另有期权到期、行情同步、转账完整性等独立检查（`health/checks/`）。
- **四级严重度**：`Info / Warning / Error / Critical`；每个问题带受影响条目、证据、`FixAction`（如 `sync_prices`、`migrate_legacy_classifications`）与 `NavigateAction`（route + query + 按钮文案）。
- **可忽略且会复现**：`health_issue_dismissals { issue_id, dismissed_at, data_hash }`；`data_hash` 变化后同一问题会重新出现，忽略不能永久压掉已经变严重的问题（迁移 `2026-01-20-000001_health_issue_dismissals`、`pages/health/health-page-sheet.test.tsx`）。
- **深链进业务页**：`/holdings?filter=negative|unclassified&healthContext=...` 让健康问题直接落到对应持仓过滤视图；提示条可清除 context（`pages/holdings/holdings-page.tsx:84-92,180-200`）。

### 2.20 国际化

- **11 种语言**：en、fr、de、es、pt-BR、zh、zh-Hant、ja、ko、it、ar（`i18n/locales.ts:3-15`）。
- **21 个命名空间**，按需懒加载，`load: "currentOnly"` 保证 zh-Hant 不塌缩到 zh；语言是显式设置，从不按系统自动切换。
- **RTL**：方向只跟随 UI 语言，`<html dir>` 在首屏前由 React 外部的 store 写入，Base UI 通过 `DirectionProvider` 同步。
- **格式化**：语言与区域是两个独立设置；每币种可覆盖区域（`currency_formatting_regions`）；时区是一等设置，用于日历日边界。

### 2.21 首次引导

- 桌面 4 步、移动 3 步（`onboarding-page.tsx:24-25`）：选择追踪模式（Holdings vs Transactions，各带明确限制说明）→ 偏好（基础货币/时区/语言/格式区域）→ 外观 → Connect（仅桌面）。
- 完成后桌面跳 `/settings/accounts`，移动跳 `/settings`。

### 2.22 快捷键与导航模式

- **命令面板**：Cmd/Ctrl+K 与 Cmd/Ctrl+P，捕获阶段拦截，忽略可编辑目标；分组 Recent / Add / Navigation / Appearance / Tools / Holdings / Accounts；移动端是全高「Quick launch」面板（`components/app-launcher.tsx:118-165,200-460`）。
- **Tools 组**含两个维护动作：「更新行情」`#update-portfolio` 与「重建完整历史」`#recalculate-portfolio`（重跑全部估值与收益）；两者都有进行中状态与禁用态（`app-launcher.tsx:287-312`、`adapters/shared/portfolio.ts:29`）。
- **估值陈旧提示**：Dashboard 余额区外层 `PortfolioUpdateTrigger` 在估值不完整或过期时显示警告条，并直接给出「更新行情 / 重建历史」按钮，同时显示 as-of 日期（`pages/dashboard/portfolio-update-trigger.tsx:59-112`）。
- **导航模式**：`sidebar | launchbar`，另有独立的 focus mode，均按 profile 持久化。
- **其他**：Linux 撤销/重做重映射、F11 全屏、数据网格 Excel 风格快捷键（Ctrl/⌘+A/C/X/V、Delete、Tab、Shift+Enter 加行、Ctrl/⌘+F 查找）；**没有**全局快捷键注册表或快捷键速查页。

### 2.23 明确不包含 / 路线图

`ROADMAP.md:96-100` 的「Up Next」未勾选项：

- **给 agent 的 CLI** —— 仓库无 `apps/cli`，MCP stdio 桥为延期项。
- **保证金账户** —— 仅四种账户类型，无 margin。
- **跨账户成本基础（ACB）与具体批次选择** —— 代码中明确拒绝。

源码中另有明确排除项：股票做空的 UI/产品策略（期权做空已上线）、再平衡的「按优劣排序证券/账户」（列为 Never build）、V1 再平衡不含税批次/洗售/批次处置策略/家庭优化/券商下单、MCP 非目标（无原始 SQL 等）、贷款模型不含托管/保险/罚息/循环信贷、支出 MCP 不含票据 OCR、服务端不做运行时替换/Web 恢复上传、Portfolio 不是账户台账合并。

### 2.24 桌面/移动宿主能力

| 能力 | 说明 | 证据 |
|---|---|---|
| 原生菜单 | macOS 应用菜单、Edit 菜单（Undo/Redo/Cut/Copy/Paste/Select All）、Settings…、Quit | `apps/tauri/src/menu.rs:20-63` |
| 菜单栏隐藏 | 设置里的「显示菜单栏」持久化到 settings，运行时切换可见性；Linux 隐藏菜单后由页面补 Ctrl+Z/Shift+Z/Y | `apps/tauri/src/lib.rs:71-114`、`commands/settings.rs:78`、`apps/frontend/src/linux-undo-redo.ts:1-25` |
| 单实例 + 深链 | `tauri-plugin-single-instance`（带 deep-link feature）；`wealthfolio://` 自定义 scheme 与 `connect.wealthfolio.app/deeplink` | `apps/tauri/Cargo.toml:75`、`apps/tauri/tauri.conf.json:54-64` |
| 窗口状态 | 记住窗口尺寸/位置 | `tauri-plugin-window-state`（`Cargo.toml:74`） |
| 自动更新 | updater 插件 + `createUpdaterArtifacts: v1Compatible`；更新对话框展示版本说明与截图；包管理器/Flatpak 安装时只提示、不自行安装 | `tauri.conf.json:22,47`、`components/update-dialog.tsx:77-96`、`README.md:243-250` |
| 原生文件/对话框/Shell/日志 | fs、dialog、shell、log 四个官方插件 | `apps/tauri/Cargo.toml:27-31` |
| 移动分享 | `tauri-plugin-mobile-share` | `apps/tauri/Cargo.toml:89` |
| 触感 | `tauri-plugin-haptics`，59 处调用（tab 切换、滑动开始、下拉刷新、图表擦洗、面板选择、周期切换） | `Cargo.toml:83`、`hooks/use-haptic-feedback.ts` |
| 相机扫码 | `@tauri-apps/plugin-barcode-scanner`，仅用于设备配对二维码 | `pairing-flow/enter-code.tsx:173` |
| 系统 Web 认证 | `tauri-plugin-web-auth`（Connect OAuth 走系统浏览器会话） | `Cargo.toml:86` |
| macOS 标题栏 | `titleBarStyle: "Overlay"`，红绿灯浮在 WebView 上，无侧栏时用 `--titlebar-nudge` 让位 | `tauri.conf.json:76`、`app-layout.tsx:54-63` |
| 数据库恢复闸门 | 原生启动时先过 `NativeDatabaseGate`，恢复完成后用 toast 提示是否需要重连 Connect | `features/database-recovery/native-database-gate.tsx`、`restored-portfolio-notice.tsx:1-30` |

### 2.25 覆盖核对表（本轮补查用）

按下面的口径逐项对过一遍，避免「模块写了但细节没写」：

| 口径 | 数量 | 是否覆盖 |
|---|---|---|
| 前端 `<Route>` | 50（含 21 设置子页、4 个重定向桩、动态 addon 路由） | 全部 |
| 设置子页 | 21 | 全部 |
| API 模块 | 36（accounts、activities、addon_network、addons、agent_access、ai_chat、ai_providers、allocation_targets、alternative_assets、assets、cloud_backups、connect、custom_providers、data_exports、database_backups、device_sync、device_sync_engine、exchange_rates、goals、health、limits、market_data、net_worth、performance、portable_backups、portfolio、portfolios、secrets、settings、shared、spending、sync_crypto、taxonomies …） | 全部（`utilities/*` 导出与数据库备份、`app/*` 信息与更新检查、`events/stream` 已补入） |
| Tauri 命令 | 379 | 按模块覆盖（commands/、mcp/、profiles、updater、menu、scheduler、domain_events、secret_store） |
| e2e 用例 | 112 | 作为功能面交叉验证（含 FX、成本基础、期权到期、债券、贷款、分区格式、手机手势、无障碍焦点环等） |
| i18n 命名空间 | 21 | 全部 |
| Rust crate | 13 | 全部 |

本轮补入首版遗漏或写得太粗的点：

1. **导入模板**可保存/复用列映射、活动映射、账户映射与 symbol 覆盖；每个账户还记住上次映射。
2. **期权是一等资产**：OCC 符号、合约乘数、到期子类型与健康检查里的「到期日未挂合约」修复。
3. **债券**：BondSpec、票息频率、国债曲线定价、面值分数报价与乘数关系。
4. **交易所目录**：ISO 10383 全量 MIC + provider 路由规则，资产表单可选 MIC。
5. **负现金审计**：账户页定位首次为负的估值日与跨零活动。
6. **手工快照**：按日期录入持仓与多币种现金余额，账户页有 snapshots 标签。
7. **领域事件 → SSE**：11 种事件驱动重算，Web 端 `/api/v1/events/stream`。
8. **Connect 的同步运行记录**、同步历史、套餐卡、发现新账户弹窗。
9. **设备配对二维码 + 相机扫码 + SAS 校验**，恢复码与恢复操作视图。
10. **宿主能力**：原生菜单与菜单栏开关、单实例 + 深链、窗口状态、自动更新与包管理器提示、原生文件/对话框/Shell/日志、移动分享、触感、系统 Web 认证、macOS Overlay 标题栏、数据库恢复闸门（§2.24）。
11. **默认收益指标**设置（`twr | irr | valueReturn`）。
12. **支出模块的细节**（§2.16）：76 条种子类别（支出 52 / 收入 17 / 储蓄 7）、7 个种子事件类型、类别排除含后代、活动按类别拆分、规则四种匹配 + 六种金额条件 + 预设版本管理、预算组与 group_buffer、`CalculationQuality` 未换算提示。

---

## 3. UI 与设计系统

### 3.1 设计系统包 `packages/ui`

- **定位**：`@wealthfolio/ui` 3.13.1，「基于 shadcn/ui 与 Tailwind CSS」，导出 `.`、`./chart`、`./styles`。shadcn 配置 `style: default`、`baseColor: slate`、`cssVariables: true`、`iconLibrary: lucide`。
- **原语层是 Base UI，不是 Radix**：`@base-ui/react/*` 覆盖 dialog、menu、select、popover、toggle、radio、scroll-area、separator、switch、tabs、tooltip、accordion、alert-dialog、avatar、checkbox、collapsible、progress、input、direction-provider。
- **规模**：`components/ui/` 68 个组件、`components/common/` 8 个、`components/data-grid/` 13 个文件（约 8.8k 行）、`components/financial/` 10 个。
- **Tailwind v4 CSS-first**：`styles.css:1` 仅 `@import "tailwindcss"`；`@theme inline` 把语义角色映射到宿主变量，包本身不带值；无 `tailwind.config.js`。

### 3.2 设计令牌

`apps/frontend/src/globals.css:85-443` 定义：

- **语义色**：`background…ring` 全套。
- **状态三元组**：`success/warning/destructive/info-subtle{-foreground,-border}`，让状态文字达到 4.5:1。
- **涨跌角色**：`--gain*`、`--loss*`、`--loss-blue`。
- **配置漂移**：`--allocation-over` / `--allocation-under`。
- **图表**：`--chart-1..9`、`--chart-stone`、`--series-1..8`、`--heatmap-*`、`--fi-stream-1..5`。
- **布局**：`--spacing-sidebar`（13.75rem）、`--spacing-sidebar-collapsed`（4.375rem）、安全区 `--inset-*`、移动导航高度与偏移。
- **控件**：`--control-size` / `--input-height`，触摸屏不低于 2.75rem。
- **每主题组件令牌**（`themes/definitions/classic.css:7-90` 作为契约）：`--radius`、`--button-radius/-image/-shadow/-border/-weight`、`--card-radius/-border/-shadow`、`--popup/dialog/badge/segmented-radius`、`--field-*`、`--switch-*`、`--overlay-*`、`--sheet-bg`、`--popup-shadow`、`--card-title-*`。**主题只改令牌，从不写选择器规则**，所以调用点自己的 class 仍然生效（tailwind-merge 会丢弃令牌 class）。

### 3.3 字体与排版

- 自托管 Fontsource：**Inter Variable**（sans）、**Merriweather**（serif）、**JetBrains Mono**（mono），外加 **Rubik Arabic** 以 `unicode-range` 追加到所有字体栈（`globals.css:9-38`）。
- **IBM Plex Mono 是未使用依赖**：装了但从未 import 或引用。
- **字号是封闭集合**：`--text-*: initial` 后重设 `2xs .6875rem` … `3xl 1.875rem`，另加 `--text-display 2rem`（1.1 行高，−0.03em 字距），48rem 以下收缩为 `min(1.875rem, 8.25vw)`。
- 额外断点 `xs = 26.875rem`；阿拉伯语强制 normal 字距；`tabular-nums` 使用 516 次。
- **`font-heading` 被使用 7 次但从未定义**（`components/header.tsx:57,64` 等）。

### 3.4 主题

8 套主题定义在 `apps/frontend/src/themes/definitions/`，由 `scripts/theme-generate.mjs` 生成：

| 主题 | 特征 |
|---|---|
| **Signature**（默认） | 无衬线；浅灰页面、近白卡片、炭黑玻璃胶囊、淡紫 info |
| **Classic**（基准） | 等宽；Flexoki 基底；语义角色继承源 |
| **Ember** | tweakcn「Claude +」几何、暖纸色、36px 控件 |
| **Cupertino** | 无衬线；iOS 26.5 分组、26pt 圆角、胶囊 |
| **Newspaper** | 直角、用分隔线而非阴影 |
| **Cyber** | 深色模式；紧角、发光 |
| **Terminal** | 等宽、深色；黑底绿字 |
| **Poster** | 无衬线；新粗野主义淡紫、黑描边 + 硬偏移阴影 |

- **生成规则**：基准主题输出 `:root`/`.dark`，其他主题输出 `:root[data-theme="<id>"]`（+ `.dark`），未设角色继承 Classic，未知 ID 回退 Classic；30 个必填角色需在明暗两模式都设置；校验会拒绝非令牌声明、`!important`、`url()`、任何选择组件的规则。
- **三个独立轴**：`data-theme`、`data-gain-colors`、`data-text-size`。
- **明暗**：`light | dark | system`；`system` 同时监听 `matchMedia` 与原生窗口主题（iOS/Android 恒报 light）；`index.html` 有 pre-paint 脚本避免闪烁。
- **涨跌配色**：`green-up`（默认）、`red-up`、`red-up-blue-down`；切换的是**角色**而非组件，treemap 色阶同步切换。
- **文字大小**：`small | default | large | extra-large` → 根字号 87.5/100/115/130%，按设备缓存，初次跟随系统字体缩放。
- **无全局密度设置**：密度是逐界面的（Activity 的 compact 视图、数据网格行高 36/56/76）。

### 3.5 应用外壳与导航

- **外壳**（`pages/layouts/app-layout.tsx:50-53`）：移动导航条件为 `isMobile || isMobileViewport`（iPad 视为桌面）；底部导航或 launch-bar；桌面 focus mode 无导航。
- **侧栏**（`navigation/app-sidebar.tsx`）：`hidden md:flex`，宽/窄切换 300ms（减少动效时禁用），折叠态为首选；含 3D 翻转 logo、合成 ⌘K 的搜索按钮、主导航、可固定 addon、addon 下拉、Connect 状态、次要导航、Web 登出、折叠开关、profile 菜单。激活态为 `bg-secondary` 填充 + `aria-current="page"`。
- **主导航**：Dashboard、Insights、Holdings、Activities、Goals、Assistant；次要：Settings。**Spending 没有顶级入口**，完全并入 Dashboard/Insights 标签。
- **移动导航**（`navigation/mobile-navbar.tsx`）：Android 用 Material 3 带标签栏 + 胶囊指示；其他平台用 LiquidGlass 浮动胶囊。竖屏 3 个主项（有固定 addon 时 2 个）+ Search + More；横屏多一项；固定 addon 会挤掉 Holdings 以保持 ≤5。每次切换触发触感反馈；More 是浮层 Sheet，含 profile 行与分组导航。
- **移动栈**（`mobile-stack/`）：每标签 iOS 风格栈，浏览器历史仍为唯一权威；iOS 曲线 `0.42s [0.32,0.72,0,1]`，下层位移 0.3、压暗 0.08，每标签保留前 3 屏、最后 3 个标签保持挂载；非顶层 `inert`；边缘滑动 20px 起始、8px 启动、10px 垂直取消、40% 或 .35px/ms 提交，忽略 `[data-no-swipe-drag]`；Android 返回键按「关弹层 → 退栈（含未保存守卫）→ 回主页 → 退出」处理。
- **Launch bar**：底部居中玻璃胶囊，可见 15 项，溢出为独立胶囊下拉。
- **命令面板**：见 §2.22；桌面为 `CommandDialog`（max-w-180、1.75rem 圆角），移动为全高 Sheet。

### 3.6 响应式与平台适配

- **行为断点**：`useIsMobileViewport()` < **768px**，`useIsCompactTableViewport()` < **1024px**，`useViewportBelow(n)`；UI 包的 `useIsMobile()` ≤767px。CSS 断点 `xs 430 / sm 640 / md 768 / lg 1024 / xl 1280`（分别使用 953/418/196/29 次），另有 45 处容器查询。
- **Dialog 自动变 Sheet**：`dialog.tsx` 在 <768px 时透明替换为 bottom Sheet（`--overlay-max-height:90dvh`）；`AlertDialog`、`CommandDialog` 继承该行为；另有 37 处显式 `side="bottom"`。
- **移动专用组件**：`HoldingsTableMobile`、`ActivityTableMobile`（虚拟化 + 无限滚动）、`AlternativeHoldingsListMobile`、移动筛选 Sheet、`MobileActivityForm`、iOS 风格 `form-rows` + `SheetScreen` 嵌套选择器、`ResponsiveSelect`/`CurrencyInput`/`SearchableSelect`/`DateRangeSelector` 的 popover↔sheet 切换。
- **≤1024px 全局移动重置**（`globals.css:848-1005`）：强制 `max-width:100vw`、`overflow-x: clip`、`.flex/.grid` 最小尺寸归零，附带白名单与 `revert-layer` 逃生口。
- **`usePlatform()`** 暴露 `platform, isMobile, isDesktop, isIOS, isAndroid, isMacOS, isWindows, isLinux, isWeb, isTauri, loading`，Tauri 下取原生、Web 下用 UA（含 iPadOS 伪装成 Mac），模块级缓存，17 处调用。
- **触控目标**：所有尺寸都有 `pointer-coarse: min-h-11` / `max-lg:min-h-11`；`icon-xs` 用 `::after` 保持 36–48px 命中区。

### 3.7 可复用模式

- **数据网格**（`packages/ui/src/components/data-grid/`）：`use-data-grid.ts` 3374 行是引擎，含核心/过滤/排序模型、`useVirtualizer`（overscan 6、滚动重置 150ms、Firefox 不测元素）、CSS 变量列宽、单元格选择 + 剪贴板、IME 守卫、查找、行增删/粘贴、文件单元格、RTL。13 种单元格变体（短文本/长文本/数字/URL/复选/单选/多选/日期/日期输入/日期时间/文件/符号/货币）。行高 36/56/76/超高。消费者：活动网格、导入审核网格、支出交易网格；较轻的 `data-table/*` 仍支撑 Holdings。
- **弹层**：所有 overlay 位于 `OverlayViewport`，跟随 `visualViewport`、用 `--overlay-max-height` 限高、键盘弹出时重新滚动聚焦字段。
- **表单**：RHF + Zod 绑定 52 个文件、137 处 `zodResolver`；金额/数量输入用 react-number-format（8 位小数精度、aria 透传）。
- **空态/骨架/提示**：`Empty` 家族（5rem 圆形图标）206 处；`Skeleton` 548 处且尺寸尽量贴合最终几何；Sonner 全局单例（移动顶部居中、RTL 下按逻辑侧翻转、自定义玻璃样式、按类型着色、106 处调用）。
- **页面基元**：`PageHeader`（粘性、`bg-background/80 backdrop-blur-xl`、滚动 10px 后加边与影、`pt-safe`、返回键、Tauri 拖拽区，25 处使用）；`DashboardCard`（标题 + 行内副标题 + 末端操作/大写 meta）；`Page`/`PageContent` 发布 `data-ptr-content`、`data-page-content` 供下拉刷新与导航避让。
- **动画数字**：`@number-flow/react` 在 `GainAmount`、`GainPercent`、余额头部懒加载。

### 3.8 无障碍

- **做得好**：对比度契约测试枚举每套主题必须定义的角色，并对 **8 套主题 × 明暗**断言正文 ≥4.5:1、环 ≥3:1（`e2e/design-system/colors.spec.ts:8-50`）；axe 扫描画廊与每个打开的 overlay（WCAG 2.1 A/AA）；键盘测试覆盖 tabs、toggle groups、overlay 焦点开闭；减少动效有全局规则 + `MotionConfig reducedMotion="user"`；RTL 有专门测试与镜像视觉基线；触控目标在 320/1024px、LTR/RTL、Classic/Ember 下测试；安全区有横竖屏测试。
- **要注意**：**axe 记录的是违规数量快照而非要求零违规**，官方注释说明「原语目前无法干净通过」，因此不能当作合规声明；**没有 skip link**；设计系统测试套件是**按需运行，不在 CI**；只有 `design-ratchet` 与 `themes:check` 在 PR 上把关。

### 3.9 设计债务棘轮

`scripts/design-ratchet.mjs` 对 `packages/ui/src` + `apps/frontend/src` 的非测试 TS/JS 做**逐文件债务棘轮**，基线在 `scripts/design-ratchet.json`，计数只能下降：

| 指标 | 含义 | 当前基线 |
|---|---|---|
| `rawColors` | 调色板 class、hex、`rgb()/hsl()/oklch()` | **343 处 / 51 个文件** |
| `signColors` | 按数值正负选 success/destructive，含 treemap `--heatmap-positive/negative-*` | 75 / 23 |
| `statusTints` | `bg-{success,warning,destructive,info}/≤30` | 31 / 15 |
| `fontSizes` | 脱离字阶的 `text-[11px]` 等 | 10 / 3 |
| `physicalDirections` | `ml/mr/pl/pr/left/right/text-left\|right/...`（识别 `ltr:`/`rtl:` 变体） | 9 / 4 |
| `pxSizes` | 除边框/环/阴影/描边与 ≤4px 发丝线外的任意 px | 0 |

文件计数上涨即失败并打印差值与修复建议；`--update` 重设基线；文件改名会把预算移交给新路径。它主要冻结遗留颜色债务（其中 55 处在 `spending/components/color-picker.tsx`），而非强制清洁。

### 3.10 逐屏构成摘要

| 页面 | 构成 |
|---|---|
| **Dashboard** | `Page` → 周期说明 + `PeriodNavigation` → 动画余额 + 隐私开关 + 健康指示（外层 `PortfolioUpdateTrigger` 提示估值陈旧）→ 区间盈亏 → 全宽历史图（`h-70`，按正负着色的渐变底，叠加 `IntervalSelector` + 日期选择）→ 容器查询两栏：`AccountsSummary` / `TopHoldings`（≤7、堆叠头像、绩效模式弹层）+ `SavingGoals` |
| **Holdings** | 三标签共享账户范围选择器、编辑模式、`ActionPalette`；Investments：汇总条（Assets/Debts/Net Worth）+ 桌面表格 / 移动卡片 + 分组折叠视图；Assets/Liabilities：替代资产表/列表、负债总览、资产详情 Sheet、估值更新、快捷新增、分类 Sheet |
| **Activity** | 两标签；三种渲染（移动虚拟表格 / 可编辑网格 / 日分组折叠表格 + 无限滚动 + 分页）；筛选（搜索、账户、类型、状态、区间）；`NeedsReviewBanner`；表单在桌面与移动间切换 |
| **Insights** | 四标签；Overview 为 15 组件可拖拽网格 + 价值条 + 甜甜圈卡 + 构成 treemap + 账户探索器 + 目标轨道 + 异动/集中度卡 + 持仓表 + 配置目标工作区 |
| **Spending** | 预算页 = 头部 + 月份切换 + `BudgetEditor`；录入页 = 现金/转账表单；交易标签 = 筛选栏 + 批量条 + 日头 + 交易卡（review 高亮、快速分类/事件、拆分 Sheet）+ 宽屏网格；洞察 = 三阶段叙事页 |
| **Goals** | 列表：头部 + 新建 + 衬线数字汇总 + 响应式卡片网格（sm:2、xl:3）+ 归档折叠；详情：头部 + 标签（overview / risk-lab / 退休），退休规划用 `--fi-stream-*` 与衬线标题；编辑：RHF+Zod 对话框、出资编辑器、自定义 lever 滑块、投影导出 |
| **Settings** | <1024px 为卡片式索引；以上为粘性 `w-60` 侧栏 + 单一 `<Outlet>`（刻意只一个，避免隐藏页跑副作用）；每页 `SettingsHeader` + `Separator` + `Card` 表单 |
| **其他** | Assistant 用 `@assistant-ui`（自己的 `.aui-*` CSS、打印样式隐藏输入区、刻意不堆栈）；Connect；Health；Account/Asset 详情；导入向导（动效步骤指示）；Onboarding（独立布局 + 拖拽区）；Login/Profile 外壳与锁屏 |

---

## 4. Chart（图表）全景

### 4.1 技术与基元

- **唯一图表库**：Recharts 3.10.1；无 d3/nivo/visx/victory/chart.js/echarts/highcharts/apexcharts。Recharts 与 `@wealthfolio/ui/chart` 也通过 iframe 沙箱暴露给 addon（`apps/frontend/src/addons/iframe/host-dependencies.ts:18,62,70`）。
- **共享基元**：
  - `packages/ui/src/components/ui/chart.tsx`：`ChartContainer`（按主题注入 `--color-<key>`、包一层 `ResponsiveContainer`）、`ChartStyle`、`ChartTooltip`、`ChartTooltipContent`（`active` 且 payload 非空才渲染；`dot`/`line`/`dashed` 指示器；只把 `aria-*`/`data-*` 透传到外层 div）、`ChartLegend`/`ChartLegendContent`、`ChartConfig`、`useChart`。
  - `packages/ui/src/chart.ts`：`export * from "recharts"` + 自定义导出，供 addon 使用。
  - `packages/ui/src/components/common/donut-chart.tsx`：`DonutChart` + `chartSliceColor`，所有配置环共用。
  - `packages/ui/src/components/ui/budget-gauge.tsx`：SVG 环形，**无任何消费者**。
- **注意**：任务清单里提到的 `apps/frontend/src/components/chart-tooltip-content.tsx` 在该提交**已不存在**，只剩它的测试；实现位于 `packages/ui/src/components/ui/chart.tsx`。

### 4.2 图表清单（45 个编号条目 = 44 个实际绘制的可视化面 + 1 个调色引擎，按页面分组）

图例：**R** = Recharts，**H** = 手写 SVG/DOM。第 10 项是调色引擎，列在表中只为说明 #9 的颜色来源。

#### 投资组合 / 绩效 / 净资产

| # | 图表 | 文件 | 类型 | 交互 | 位置 |
|---|---|---|---|---|---|
| 1 | 绩效主图 | `components/performance-chart.tsx:148` | R `ComposedChart`：活动序列填充 `Area` + N 条对比 `Line` | 工具提示按降序排名（≤6 行 + 「+N」，活动行必留）；悬停游标；**无缩放/刷选/图例开关**；可选末端标签 | Insights › Performance › 「Performance」卡 |
| 2 | 投资/账户历史 | `components/history-chart.tsx:141` | R `AreaChart`，`stackOffset="sign"`，双轴隐藏 | 悬停/触摸擦洗显示净投入虚线（透明度 0→0.8）+ 第二行提示；快照 `ReferenceDot` + B/S/SP/A 字母标记可点；<1025px 提示器翻到下方；移动端擦洗触感 | Dashboard、Account 页、AI 估值工具 |
| 3 | 资产行情历史 | `components/history-chart-symbol.tsx:64` | R `AreaChart`，X 隐藏，Y 仅在 ALL/1Y 显示 | 提示含价格 + 当日买/卖/拆股行（数量 × 价格）；平均成本虚线 `ReferenceLine` + 右侧价格；活动标记可点开 `ActivityDateSheet`；提示 `zIndex:40` | 资产详情价格卡、替代资产页 |
| 4 | 净资产图 | `pages/net-worth/net-worth-chart.tsx:127` | R `AreaChart`，Y/X 隐藏 | 提示补充资产与负债拆解；**内联复制了一份 80ms 节流的擦洗触感**；零线虚线 `4 4` 带 `0` 标签 | Dashboard › Net Worth |
| 5 | 类别趋势（抽屉） | `net-worth/components/category-trend-chart.tsx:11` | R `AreaChart`，无轴 | 无提示 | Net Worth 拆解行抽屉 |
| 6 | 收入历史 | `pages/income/income-history-chart.tsx:69` | R `ComposedChart`：累计 `Area`（右轴）+ 2 组 `Bar`；第二模式为按账户堆叠 | 视图切换 Combined / By account（>1 账户才出现）；桌面才显示 `ChartLegend`（combined 模式强制空 payload）；**自己写了 `window.innerWidth < 768` 监听**而非共享 hook | Insights › Income |
| 7 | 币种饼图 | `income-page.tsx:306-360` | R `Pie` + `Cell` | `cursor={false}`、`allowEscapeViewBox`、RTL 反向 | Insights › Income KPI 卡 |
| 8 | 绩效对比表（图表伴生） | `performance-page.tsx:1040` | DOM `<table>` | 行点击选序列、眼睛按钮切换绘制、**擦洗时显示该日各序列数值** | Performance 主图下方 |

#### 持仓 / 配置

| # | 图表 | 文件 | 类型 | 交互 | 位置 |
|---|---|---|---|---|---|
| 9 | 构成 treemap | `pages/holdings/components/composition-chart.tsx:282` | R `Treemap` + 自绘 rect/text | 瓦片是 `/holdings/:id` 链接；颜色 = 收益率（daily/pnl/return）；自定义卡式提示；收益率与 symbol/name 两个开关均持久化；`ResizeObserver` 量宽 | Insights › Overview › Composition |
| 10 | treemap 调色引擎（非图形，仅调色） | `treemap-palette.ts` | 纯 TS | 用 canvas 把 `--heatmap-*` 解析为 sRGB；`MutationObserver` 监听 `class`/`data-theme`/`data-gain-colors`；WCAG 对比度选标签色；饱和斜坡 `t = m/(m+k)` | 供 #9 与探索器使用 |
| 11 | 可下钻甜甜圈（资产类/地区/行业） | `drillable-donut-chart.tsx:34` | R `PieChart`（180°→0° 半环，共用 `DonutChart`） | 悬停换中心标签 + 激活环；有子级则下钻，否则回调开配置 Sheet；面包屑上行；层级清空自动回根 | Insights › Overview ×3 |
| 12 | 可下钻账户甜甜圈 | `drillable-account-chart.tsx:33` | 同上 | 多账户组下钻，单账户组直接回调；面包屑；不可用状态链到 `/health` | Insights › Overview › Accounts |
| 13 | 配置甜甜圈（当前 vs 目标） | `pages/allocation-targets/components/allocation-donut.tsx:25` | R `Sector` 逐行绘制 | 悬停扇区外弹 5px、其余压暗 0.3，中心显示类别/%/金额/高于或低于目标；与行列表共享 hover 状态 | 配置目标 › 当前 vs 目标 |
| 14 | 持仓甜甜圈（高亮卡） | `pages/insights/overview/holdings-donut-card.tsx:77` | H：SVG `path` 弧（0–100 viewBox） | 悬停/聚焦 chip 或弧 → 弧加粗 +2.5、其余 35% 透明度、中心换值；chip 是真 `<Link>`；`role="group"` + `aria-label`，svg `aria-hidden` | Insights › Overview › Holdings |
| 15 | 紧凑配置条 | `holdings/components/compact-allocation-strip.tsx:44` | H：flex 堆叠条 + 图例 chip | 段悬停提示（% + 金额），点击/键盘回调；`role="button"`、`tabIndex` | Holdings › 配置 Sheet |
| 16 | 组合探索器分段条 | `insights/overview/portfolio-explorer.tsx:92` | H：flex 条 | 仅 `title` 提示；标签用 WCAG 可读色；≥8% 才显示文字 | Insights › Overview |
| 17 | 目标轨道 | `insights/overview/target-rails-card.tsx:47` | H：宽度百分比条 | 横向滚动 | Insights › Overview › Targets |

#### 支出

| # | 图表 | 文件 | 类型 | 交互 | 位置 |
|---|---|---|---|---|---|
| 18 | 支出对比条 | `spending-tab-content.tsx:1219` | R `BarChart` + `Cell` | 单条点击跳到 `/activities?tab=spending&from&to`（钳制在当前区间）；未来桶用 `FUTURE_BAR` 且不可点；平均虚线；提示显示当期/上期/差值 | Dashboard › Spending |
| 19 | 支出类别 treemap | `spending-tab-content.tsx:1713` | R `Treemap` | 瓦片点击进类别流水；`role="button"`、`tabIndex`、`aria-label`、Enter/Space；装饰性 `<text>` `aria-hidden`；<56×32px 隐藏标签 | Dashboard › Spending › Where it went（地图视图） |
| 20 | 支出类别排名条 | `spending-tab-content.tsx:1940` | H：堆叠 flex 条 + 分组行 | `title` 提示；分组可折叠；行点击进类别列表 | 同上（列表视图） |
| 21 | 预算折线卡 | `spending/components/budget-line-chart-card.tsx` | **纯 H**：`viewBox="0 0 320 110"` 路径 + `preserveAspectRatio="none"` + `non-scaling-stroke` | 累计实际（实线）、历史中位节奏（虚线 `3 4`）或目标节奏、目标/预测胶囊；每类别 SVG 环（56px，dasharray）可点进流水；月份 ‹ › | Dashboard › Spending 右栏 |
| 22 | 星期 × 小时热力图 | `reports/insights/when-you-spend-card.tsx:43` | H：CSS grid 的 div/button | 单元 `title`（日期范围 + 金额）；传 `onCellClick` 时每格是 `<button>` 打开 `HeatmapCellSheet` | 支出洞察 › When you spend |
| 23 | 事件时间线 | `reports/insights/events-timeline-card.tsx:53` | H：单 `<svg>` | 日支出面积 + 折线、正常节奏虚线、事件高亮矩形与带、月网格、今天点；点/悬停事件带选中并联动详情；‹ › 翻窗 | 支出洞察 › When & where |
| 24 | 事件迷你图 | `reports/insights/event-detail-panel.tsx:725` | H：80×22 路径 | 无 | 事件详情面板 |
| 25 | 类别迷你图（What changed） | `reports/insights/what-changed-stage.tsx:622` | R `AreaChart`（无轴无提示） | 卡片是 `role="button"` 进类别；胶囊显示 ↑/↓ % | 支出洞察 › What changed |
| 26 | 资金流桑基图 | `reports/insights/money-flow-chart.tsx:95` | R `Sankey`，`accessibilityLayer={false}`，自定义 node/link | 悬停高亮该节点血缘并压暗其余；提示占比与成员；**点击放大**到分组/类别；roving-tabindex 键盘导航（Tab 一次、方向键、Home/End、Enter/Space）；移动端点击切换提示、省略类别列；`clipPath` 揭示（减少动效时关闭） | 支出洞察 › Where I am › Money flow |
| 27 | 净现金流卡 | `reports/insights/where-i-am-stage.tsx:733` | H：1.5px 进度条 | 无 | 支出洞察 › Where I am |
| 28 | 节奏表 | `where-i-am-stage.tsx`（`computePace` L307） | H：条 + 节奏刻度 | 刻度 `title` | 同上 |
| 29 | 类别层级行条 | `reports/category-hierarchy-table.tsx:362` | H：1.5px 条 | 行展开/排序/点击 | 支出洞察 › Where I am |

#### 目标

| # | 图表 | 文件 | 类型 | 交互 | 位置 |
|---|---|---|---|---|---|
| 30 | 退休组合投影 | `retirement-planner/components/retirement-portfolio-chart.tsx:364` | R `AreaChart`：`portfolio`（填充，正/偏轨配色）+ `target`（虚线 `6 4`） | X 为「Age N」；Y `[0, max*1.22]`；提示列起止组合、所需资本、供款、收入、支出、提取、净变化；**目标里程碑**（`ReferenceDot` + 图标、虚线环、防重叠堆叠），悬停/聚焦显示卡片、Enter/点击打开目标；FI 参考线 `4 3`；退休线；带金额标签的折线标注 | Goals › 退休计划 |
| 31 | 退休覆盖率 | `retirement-coverage-chart.tsx:148` | R `AreaChart` + `Line`：堆叠退休收入 + 组合提取 + 缺口，虚线计划支出 | 提示：计划支出、已用收入、已用提取、未覆盖、税、覆盖率（≥100/≥75/其他三色） | Goals › 退休计划 |
| 32 | Monte Carlo 扇形 | `risk-lab-page.tsx:837` | R `AreaChart`：不可见 p10 + 带状 + p50 线 | 提示列 P90/P75/P50/P25/P10；目标年龄与中位 FI 参考线带说明 | Goals › Risk lab |
| 33 | SORR 情景对比 | `risk-lab-page.tsx:1682` | R `LineChart`，每情景一条线 | 多行提示；情景 0 实线 2.2px，其余虚线 `4 4` | Risk lab |
| 34 | 敏感性矩阵 | `risk-lab-page.tsx:1167` | H：`<table>` 热力单元 | 基线单元描边；按差值的 success/warning/destructive 渐变 | Risk lab |
| 35 | Save-up 投影 | `save-up/components/save-up-projection-card.tsx:117` | R `AreaChart` + `Line`：名义面积、±2% 收益带、虚线目标 | X 为**数值时间**（使不足一月的步进也能正确绘制）；Y 隐藏；提示列预测/目标/高/低利率；计划末竖线 + 日期；两个末端 `ReferenceDot` 标签 | Goals › Save-up › Projection |
| 36 | 储蓄里程碑轨道 | `save-up/components/savings-milestones-card.tsx:62` | H：轨道 + 点 | 无（静态，已达成 vs 预计日期） | Goals › Save-up 详情 |
| 37 | 目标进度条 | `goals/components/goal-card.tsx:67` | H：条 + 20 段分隔 | 无 | Goals 卡片 |

#### 其他

| # | 图表 | 文件 | 类型 | 交互 | 位置 |
|---|---|---|---|---|---|
| 38 | 预算环/仪表 | `packages/ui/src/components/ui/budget-gauge.tsx` | H：两个 SVG `circle` + dasharray | 卡片 `onClick` | **未使用** |
| 39 | 贷款余额时间线 | `alternative-assets/components/loan-timeline.tsx:325` | R `AreaChart`，`accessibilityLayer` | 实线历史 + 虚线 `4 4` 预测；提示含余额、确认/预计标签、当日事件；事件标记（续期图标/还款点）可聚焦/编辑；今日/续期/清偿参考线；YTD/1Y/5Y/ALL 药丸 | 资产详情 › 替代资产 › Loan |
| 40 | 贷款本金已还环 | `loan-summary-strip.tsx:57-74` | H：SVG `circle`，`pathLength="100"` | 无 | 同卡头部 |
| 41 | 净资产构成条 | `net-worth/components/composition-bar.tsx:13` | H：flex 条 | 每段提示（名称 + %） | Net Worth 拆解表 |
| 42 | Momentum 条 | `net-worth/components/momentum-card.tsx:23` | H：div 条 + 零轴 | 每根 `title` | Net Worth › Momentum |
| 43 | Velocity 表 | `net-worth/components/velocity-card.tsx:33` | H：1px 条 | 无 | Net Worth |
| 44 | AI 持仓 treemap | `ai-assistant/components/tool-uis/holdings-tool-ui.tsx:637` | R `Treemap` | `TreemapTooltip` | AI 助手持仓结果 |
| 45 | AI 月度收入条 | `tool-uis/income-tool-ui.tsx:400` | R `BarChart` | >12 个月时抽稀 X 标签；提示月份 + 金额 | AI 助手收入结果 |

### 4.3 配色约定

- **语义涨跌令牌**（`globals.css:471-525`）：`--gain → --success`、`--loss → --destructive`；`[data-gain-colors="red-up"]` 交换两者并同步交换热力色阶；`red-up-blue-down` 把 `--loss` 指向主题的 `--loss-blue`。数值与增量用 `text-gain`/`text-loss`；**错误与确认始终用 success/destructive**，不得借用涨跌色。
- **分类色板**：`--chart-1…9`（甜甜圈、柱状、按账户收入）；Classic 刻意不含红（「红会被读成亏损」）。`chartSliceColor(index)` 循环前 7 色，之后以 50% 混向 `--card`，让长尾读作「其余」。
- **对比色板**：`--series-1…8`，在卡片上保证 ≥3:1；`PERFORMANCE_CHART_COLORS` 做映射。
- **专用色**：`--chart-stone`（上期柱）、`--net-worth`（净资产线，Classic 金色，刻意既非涨也非跌）、`--investments`（= `--gain`）、`--heatmap-*`、`--fi-stream-1…5`（退休收入流）。
- **行为与风险着色只出现在验证过的角色上**，没有按组件重定义。

### 4.4 线型语义

| 含义 | 编码 | 例子 |
|---|---|---|
| 上期 | 中性 `--muted-foreground` 40% 透明，或 `--chart-stone` | 收入上期柱、支出对比条 |
| 基准 / 其他序列 | `--series-N` 0.75 描边透明度、1.5px；活动序列最后画、最强（2.25px 面积） | 绩效图 |
| 目标 / 所需 | 虚线、无填充（`6 4`） | 退休目标、覆盖率计划支出、Save-up 目标 |
| 净投入 | 虚线 `5 5`，悬停时 0→0.8 透明 | 历史图 |
| 节奏 / 均值 / 参考 | 虚线 `3 3`/`3 4`/`4 3`，约 0.35–0.5 透明 | 预算节奏、支出均值、贷款今日/续期、FI 年龄 |
| 预测 / 投影 | 虚线 `4 4`、0.6 透明 | 贷款预测 |
| 零线 | `--muted-foreground` 0.4–0.45，有时虚线 `4 4` 带 `0` 标签 | 绩效、净资产、现金流 |
| 「非真实数据」 | 斜线纹理（`--bar-stripe`）或折成 `+N` | 桑基「更多」节点、预算超支斜纹 |
| 未来桶 | 独立 `FUTURE_BAR` 填充且不可交互 | 支出对比 |

### 4.5 轴、提示与数字格式

- **百分比轴**：`performance-chart-axis.ts` 用 `PERCENT_STEPS` 阶梯（0.001…100）选能给出 ≤5（桌面）/≤3（紧凑）区间的最小步长；刻度取整（无浮点漂移，归一化 `-0`）；小数位数由步长推出（`2.5% → 1`、`0.25% → 2`）。
- **日期轴**：从不固定索引间隔。`performanceAxis` ≤92 天用等距日、之后月初、再之后年初；月份重复或跨度 >366 天时标签加年份；可选 `edgeGap` 把半截标签挡在手机边缘外。
- **金额轴**：几乎统一 `formatCompactAmount(value, currency)`，提示内用 `formatAmount` 精确值；隐私模式下轴与提示值都替换为 `••`/`••••`（部分图表用 `***`）。
- **提示器两族**：共享 `ChartTooltipContent`（简单配置驱动）+ 14 个定制渲染器（绩效排名、净投入、活动列表、退休、覆盖率、Save-up、桑基等）。定制提示器共用外观（`bg-popover`/`bg-background`、`border`、`rounded-md`、`p-2`、`text-xs`、`shadow-md`、`tabular-nums`、`pointer-events-none`），但**没有共享卡片基元**，内边距与排版会漂移。
- **图例**：只有收入图接了 `ChartLegendContent`；其他图表用卡内彩色 chip/徽章代替；已孤立的现金流图用 Recharts 原生 `Legend`。
- **隐藏轴是价值历史族的默认**：历史图、净资产、类别趋势、贷款时间线都由页面头部数字和周期选择器承担刻度，避免刻度与面积抢视觉。

### 4.6 周期选择器与图表的绑定

| 选择器 | 选项 | 持久化 | 驱动图表 |
|---|---|---|---|
| `IntervalSelector` | `1D 1W 1M 3M 6M YTD 1Y 5Y ALL`，默认 3M | 可选 `storageKey` | 历史图（Dashboard、Account、资产页默认 3M、替代资产 ALL）、AI 估值 |
| `DateRangeSelector` | `1D…5Y ALL` + 自定义日历，可 `hiddenRanges`（绩效隐藏 1D） | 页面所有 | 绩效图 |
| `SpendingPeriodSelector` | `1W MTD LAST_MONTH 3M 6M YTD 1Y` | 页面 + 与 Dashboard 标签共享选择 | 所有支出报告图 |
| `IncomePeriod` | `YTD LAST_YEAR ALL` | 页面状态 | 收入历史 |
| 贷款区间药丸 | `YTD 1Y 5Y ALL` | 本地 | 贷款时间线 |
| 预算月份 ‹ › | 逐月，封顶当月 | `?month=` 链接 | 预算折线 |

所有选择器都标 `data-no-swipe-drag`，让水平拖动滚动药丸而不是切换移动页面。Dashboard 还会按周期调图表定义域跨度：`minDomainSpanRatio` 1D/1W 0.035 → 1M/3M 0.08 → 6M/YTD/1Y 0.16 → 5Y/ALL 0.2；净投入上限比 1.4/2.2/2.8（`dashboard-content.tsx:34-70`）。

### 4.7 擦洗、触感、响应式、可访问性、性能

- **擦洗 + 触感**：`use-chart-scrub-haptic.ts:10` 在每个新刻度最多每 80ms 触发一次 selection 触感；消费者为绩效图与历史图。`useHapticFeedback` 在非 Tauri/移动端为空操作，并按需动态 import `@tauri-apps/plugin-haptics`。**净资产图内联复制了同一 80ms 节流**，值得合并。
- **触摸状态机**：绩效图忽略 `touchend` 后迟到的 `touchmove` 并抑制触摸后浏览器模拟的鼠标事件；历史图只在手指按下时触发触感。
- **手机上绩效图用页面级数字替代提示器**：`onScrub(date)` 把日期抬到页面，替换 Return 主数字并显示 `start – scrubbed date` 区间；对比表也显示该日各序列值。历史图用「第二行提示」实现同类效果。
- **响应式**：`useIsMobileViewport()` = <768；`useViewportBelow(1025)` 用于提示器翻转；`useIsCompactTableViewport()` <1024。每个交互图表面都标 `data-no-swipe-drag`。手机专用变体：绩效紧凑模式（抽稀、无提示器、镜像 y 标签、右侧轴）、收入（更少 x 标签、更窄柱、无右轴、无图例）、桑基（无类别列、更小 gutter、点击式提示）、支出热力（8 小时桶）、支出洞察用日历卡替换时间线。
- **固定高度占主导**：`h-70`（Dashboard/净资产）、`h-120`（账户）、`h-125`（构成）、`h-55`（支出 treemap）、`h-65`（已孤立现金流图）、`h-27.5`（预算折线）、280/300/320px（目标）。只有退休图与桑基按宽度排版注释。
- **`RenderableChartContainer`**：因为 `ResponsiveContainer` 在拿到尺寸前不渲染，该组件用 `ResizeObserver` 量宽并传 `initialDimension`（`minWidth/minHeight 0`），带 `fallback` 槽。
- **可访问性（分档明显）**：
  - **有**：桑基（`role="group"` + `aria-label`、节点 `role="button"/"img"`、`aria-describedby` 提示、roving tabindex、方向键/Home/End、`accessibilityLayer={false}` 避免 SVG 二次 Tab 停靠）、支出 treemap 瓦片、退休图里程碑、持仓甜甜圈、配置条、贷款时间线。
  - **无**：价值历史族、绩效图、收入图、净资产图、覆盖率/Save-up/Risk Lab 图、预算折线、热力图与进度环都没有 `role="img"`、`aria-label` 或描述，唯一数据通道是悬停；Recharts 自带无障碍层未禁用，但无人提供文字摘要。
  - **无表格回退**：唯一的表格伴生是绩效页的 `ComparedSeriesTable`，且它是图表的兄弟而非替代；没有 `aria-live`（移动擦洗把数值推进页面主数字是最近似的播报）。
  - 隐私模式被视为无障碍相邻需求：所有轴/提示/中心标签切成圆点而不是隐藏图表。
- **性能**：
  - **抽稀只有一处**：绩效图 `thinPoints`（步长 `ceil(n/160)`，必留最后一点），仅手机路径；桌面绘制每个日点；无 LTTB/min-max 抽稀，`apps/frontend/src/lib` 也没有采样工具。
  - **记忆化**：重型变换按数据/周期 `useMemo`（绩效图构建一份行数组 + 每序列一个 `Map` 而非逐日扫描；净资产、收入、支出、桑基构建同理）。
  - **Recharts 规避技巧**：`noVerticalGridPoints` 阻止首渲染时逐个标签测量（1300 点曾耗时约 1 秒）；到处显式 `ticks` + `interval={0}` 阻止不规则自动抽稀；18 处 `isAnimationActive={false}`；桑基在减少动效下关闭 motion。
  - **Canvas 探测**：桑基标签宽度与 treemap/探索器对比度解析都有缓存（`useTextMeasure` memo map、按主题属性快照的 palette），仅在主题/模式变化时重算。
  - **未虚拟化**：没有需要虚拟化的图表；最大列表（treemap 瓦片、桑基节点）由 top-N 折叠封顶。

### 4.8 数据来源

| 序列形状 | 生产者 | 消费者 |
|---|---|---|
| `ReturnData[] {date, value}` | `performance-chart-series.ts` 的 `comparablePerformanceChartData`（按日期取交集，使对比从所有线都有数据处开始） | 绩效图 |
| `HistoryChartData {date,totalValue,netContribution,currency,isUnavailable}` | Dashboard 映射 `valuationHistory`、账户页 `chartData`、净资产 `parseHistory` | 历史图、净资产图 |
| `{timestamp,totalValue,currency,activities[]}` | `asset-history-card.tsx` 的 `buildChartActivityData` 按日期键连接行情与活动搜索结果 | 行情历史 |
| 月度金额 + 上期 + 按账户 `byMonth` | 收入页周期汇总 | 收入历史 |
| `MonthBucket[]` | `useSpendingReport` | 预算折线、支出对比、迷你图、桑基、净现金流卡、已孤立现金流图 |
| `ComparisonChartRow` | `lib/chart-comparison.ts` 的 `comparisonBuckets`（按日历位置对齐日/周/月桶，保留另一月不存在的 31 日） | 支出对比条 |
| `MoneyFlowGraph {nodes,links,totals}` | `lib/money-flow.ts` 的 `buildMoneyFlowGraph`（合成 Refunds 流入与 Left over/Shortfall 使每列平衡；<1% 叶子折成「+N more」；`focusMoneyFlowGraph` 放大到单类别子类） | 桑基 |
| `CategorySparklineRow` | `what-changed-stage.tsx:496` 的 `buildSparklineRows`（按 `\|Δ\|` 排序） | What changed 迷你图网格 |
| `ChartPoint {age, portfolio, target, withdrawal, ...}` | 后端轨迹 | 退休图 |
| `CoverageProjectionPoint` | 后端覆盖率投影 | 覆盖率图 |
| `MonteCarloChartPoint` | 后端 Monte Carlo | 扇形图 |
| `SorrScenario {label, portfolioPath[]}` | SORR 压力运行 | 情景线图 |
| `SaveUpProjectionPointDTO` | `crates/core/src/planning/save_up.rs`（带 = ±2% 收益） | Save-up 投影 |
| `BudgetSnapshot.computed` | 预算 API | 预算折线、环、目标轨道 |

两个值得注意的后果：绩效图按日期取交集意味着**对比线不一定从所选区间的起点开始**；末端标签只有绘制的最后值与页面 Return 主数字在 5e-5 内一致时才显示。历史图按点收 `isUnavailable` 而非整条序列标记，所以未知估值会在线内产生断口，而不是丢掉整个区间。

### 4.9 空态、加载、错误

| 模式 | 实现 |
|---|---|
| 返回 `null` | 净资产图、历史图、类别趋势、退休图（`data.length<2`）——由页面承担占位，避免图表卡显示空轴 |
| 卡片骨架贴合图表尺寸 | 构成（`h-125`）、收入历史、可下钻（`h-30 w-30` 环）、预算环、迷你图网格（8 卡）、净现金流、When you spend、桑基（`MoneyFlowSkeleton` 三列）、敏感性（25 格脉冲） |
| `Empty` 原语（图标 + 标题 + 描述） | 收入历史、构成、支出「钱花哪了」、绩效、可下钻甜甜圈 |
| 行内引导动作 | 预算折线 `target<=0` → 「设置预算」链接；支出环 → 「没有预算/去设置」 |
| 错误带重试 | 绩效（`AlertFeedback` + 重载）、支出对比上期（`role="alert"` + 重试）、事件（`EventsErrorCard`）、Risk Lab Monte Carlo 错误文案 |
| 数字占位 | 隐私开启时 `••••`/`••`；缺起始值 `N/A`；空提示行 `—` |

### 4.10 已孤立/死代码图表

经全仓搜索文件名与导出名确认无导入者：

| 文件 | 导出 | 备注 |
|---|---|---|
| `reports/cashflow-area-chart.tsx:37` | `CashflowAreaChart` | R `ComposedChart`，收入/支出渐变面积 + 净额线、顶部图例、定制提示、骨架。完整实现但从未挂载 |
| `reports/cashflow-diverging-bars.tsx:53` | `CashflowDivergingBars` | `stackOffset="sign"`，收入上扬、支出下压、净额线、零线、裁掉前导空月 |
| `reports/day-of-week-chart.tsx:42` | `DayOfWeekChart` | R `BarChart`，Y 隐藏，`Cell` 按峰值缩放透明度，页脚最小/最大 |
| `reports/spending-rhythm-heatmap.tsx:34` | `SpendingRhythmHeatmap` | 12×7 DOM 热力，`title` 提示，最重一天页脚 |
| `reports/category-sparkline-grid.tsx:50` | `CategorySparklineGrid` | R 迷你图卡 + ±% chip + 链接 |
| `reports/budget-vs-actual-bars.tsx:66` | `BudgetVsActualBars` | 行布局 + 进度条 + 状态药丸 + 汇总计数 |
| `reports/overall-budget-meter.tsx:27` | `OverallBudgetMeter` | 周期缩放预算表 + 斜纹超支 |
| `reports/hero-strip.tsx:53,206,366` | `PeriodSummaryHero`、`BudgetStatusHero`、`CashflowHero` | 半弧/节奏标记 hero |
| `packages/ui/src/components/ui/budget-gauge.tsx` | `BudgetProgressRing`、`BudgetGaugeCard`、`BudgetGauge` | 从 barrel 导出，零消费者 |
| `components/chart-tooltip-content.test.tsx` | — | 被删组件的遗留测试 |

即：支出模块随包发了**两套完整但未使用的现金流图族**（面积 vs 发散柱）与一个未用的环形仪表原语。任何按文件 grep 得出的「图表数量」都会高估实际 UI。

---

## 5. 观察与风险

### 5.1 架构层面

1. **两个宿主 + 一个内核**是这套代码最扎实的部分：计算被收进无 I/O 的纯内核，宿主只负责 UI 事件、认证与调度；「诚实降级」原则（缺输入产生带类型的状态与诊断，绝不静默置零或静默汇率 1）在引擎文档中明确成文。
2. **适配器在编译期切换**（Vite alias on `BUILD_TARGET`）意味着桌面与 Web 走完全相同的业务代码，但任何适配器接口漂移都只会在另一个构建目标下暴露；TypeScript 侧靠 `adapters/index.ts` 默认指向 Tauri 兜底。
3. **292 个 REST 路由 / 379 个 Tauri 命令**说明能力面很宽；代价是双份端点维护，且部分能力（如数据库恢复）在两端行为不同（服务端是离线命令，无运行时替换）。

### 5.2 产品层面

1. **性能语义仍是全应用最陡的学习曲线**：TWR / IRR / Value Return / Price Return 四套方法 + 「按覆盖度返回」+ 拒绝情形清单，UI 上靠文案与禁用态解释；历史上曾出现「同一卡片上美元盈亏与百分比收益来自不同概念」的问题（该设计文档已废弃，但其问题陈述仍值得读）。
2. **Holdings 模式 vs Transactions 模式的边界**由引导页明确告知限制，这是好设计；但混合范围（部分账户快照、部分账户流水）的汇总仍是最容易让用户困惑的地方，`isValuationComplete` / `valueStatus` 这套状态机是主要防线。
3. **再平衡被严格限定为「用户自己的目标 + 用户自己选的规则」**，代码里写明从不排序或挑选证券；这是合规与信任上的正确取舍，也意味着它不会给出「买什么」的答案。
4. **Connect 是唯一收费点**，且客户端开源、云端闭源；不使用它时手动追踪与 CSV 导入永久免费，这个边界在产品与代码里是一致的。

### 5.3 UI 层面

1. **主题令牌契约**（主题只改令牌、不写规则）是这套设计系统最有价值的约束：8 套主题能共存而不互相污染，调用点的 class 始终优先。
2. **`design-ratchet` 冻结了 343 处原始颜色**，说明「令牌化」尚未完成；它是有用的防回退闸门，但不是清洁度证明。
3. **设计系统测试（视觉、axe、RTL、触控、安全区）全部按需运行**，CI 只跑 ratchet 与 `themes:check`；这是当前 UI 质量保障最大的缺口。
4. **无障碍呈两极**：桑基、treemap 瓦片、里程碑、甜甜圈做到了键盘可达 + 语义化，而所有价值历史类图表只有悬停一条通道，且没有表格回退。
5. **零散不一致**：两套擦洗触感实现、两套移动视口判断、三种隐私占位符（`••`/`••••`/`***`）、14 个各写各的提示器、目标/Risk Lab 里硬编码的 `hsl()` 绕过主题（因此这些图在 8 套主题下保持固定配色）。

### 5.4 图表层面

1. **设计语言统一度高**：线型语义（目标 `6 4`、净投入 `5 5`、节奏 `3 3`、预测 `4 4`）、隐藏轴的价值历史族、按周期调定义域、涨跌角色化，读起来像一套系统而非拼装。
2. **只有一处抽稀**且仅手机路径；桌面绩效图绘制全部日点，长周期（ALL，数千点）依赖 `noVerticalGridPoints` 与显式 ticks 撑住首渲染。
3. **无缩放/刷选**：除桑基的语义下钻与甜甜圈下钻外，没有任何 brush/zoom；序列显隐靠图外表格或徽章，而非图内图例。
4. **图表可访问性是最大技术债**：44 个可视化面里只有约 6 个（桑基、支出 treemap 瓦片、退休里程碑、持仓甜甜圈、配置条、贷款时间线）具备完整键盘/读屏支持，其余只有悬停。

---

## 6. 证据与局限

- 本报告全部结论来自该提交的源码与仓库内文档；行号对应 `348ab5dc`，后续提交可能位移。
- 未运行应用（本机无 Rust 工具链、未安装 pnpm 依赖），因此**未做浏览器实测**：布局在真实视口下的表现、动画时序、触感反馈、主题切换的视觉结果均为源码推断。凡涉及「看起来如何」的描述都以 CSS/组件实现为依据，未做像素级验证。
- `docs/features/performance-semantics-design.md`、`docs/features/allocations/rebalance-algorithm.md`、`sota-target-model-spec.md` 均被文档自身或代码标记为历史/废弃；本报告在引用时已注明，并以代码为准。
- `README.md` 的品牌与营销描述（如「30+ 券商」「11 种语言」）已与代码交叉核对（`crates/connect`、`i18n/locales.ts`），一致。
- 图表数量统计口径：44 个实际绘制的可视化面包含手写 SVG/DOM 的环、条、热力、时间线与表格热力，**不含**纯静态示意图（如 Connect 的设备→云→券商流程图）与纯装饰性进度条；若只数引用 Recharts 的渲染文件，则为 26 个（24 个在 `apps/frontend`、2 个在 `packages/ui`）。
- 设计系统组件数量按文件计（68 个 `ui/`、8 个 `common/`、13 个 `data-grid/`、10 个 `financial/`），其中 `components/ui/index.ts` 是 0 字节残留文件。
