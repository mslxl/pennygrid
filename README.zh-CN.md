<div align="center">

<img src="assets/icon/macos.png" width="112" alt="拾格图标">

# 拾格 Pennygrid

**本地优先的个人账本，统一管理日常收支、投资和净资产。**

[English](README.md) · 简体中文

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.webp">
  <img src="docs/screenshots/overview.webp" width="820" alt="总览：净资产、待报销、预算和一年走势">
</picture>

</div>

拾格是一款本地优先的个人财务应用，使用同一本复式账记录日常收支、投资以及资产和负债，
并据此生成净资产、预算和各类报表。

账本保存在用户设备上，无需注册账号。多台设备可以直接同步，或经由可选的中继同步，全程端到端加密。

<p align="center">
  <img src="docs/screenshots/phone-overview.webp" width="23%" alt="iPhone 上的总览">
  <img src="docs/screenshots/phone-record.webp" width="23%" alt="在 iPhone 上记一笔">
  <img src="docs/screenshots/phone-spending.webp" width="23%" alt="iPhone 上的支出看板">
  <img src="docs/screenshots/phone-asset.webp" width="23%" alt="iPhone 上的单个资产">
</p>

## 主要特性

- **统一账本：** 收支、投资、资产和负债记录在同一本复式账中。购买基金和信用卡还款记为账户间转移，报销到账不计为收入。
- **本地优先与加密同步：** 设备之间可直接连接，也可经由中继连接，中继支持自建。共享账本同样采用端到端加密。
- **Agent 接入与审核：** Claude Code、Codex 等 MCP 客户端可以查询账本并提交流水。默认情况下，提交的内容经用户审核后入账。
- **付款识别：** Android 支持识别支付宝、微信支付和主要银行的付款成功页，iPhone 支持通过用户配置的 AI 服务识别截图。
  识别结果会预填到记账页，由用户确认后保存。
- **数据导入：** 支持钱迹、支付宝、微信和券商账单，写入前可设置账户对应关系并核对导入后的余额。
- **自动估值：** 自动获取行情和汇率，用于计算持仓市值和净资产。
- **多币种账户：** 单个账户可持有多种货币，余额分别记录，结算币种可配置。
- **退休规划：** 提供 FIRE 推算，并通过风险实验室进行蒙特卡洛模拟、压力测试和敏感性分析。

支持 macOS、iOS、Android 和网页，界面语言为简体中文和英文，提供 Liquid Glass 和经典两套主题，
均有浅色和深色模式。

## 功能说明

### 日常记账

- 支持二级分类、商家、优惠和附件。
- 支出可标记为待报销，支持单笔、批量或按事件结清，也支持部分报销。
- 支持以事件归集跨分类的流水，例如旅行或搬家。
- 单笔流水可设为不计入收支、不计入预算或两者均不计入，账户可设为不计入总资产。
- 支持搜索、筛选、批量编辑，以及将筛选结果导出为 CSV。删除的流水不再计入余额和统计，历史记录仍会保留。

| 记一笔 | 流水 |
| --- | --- |
| ![记录一笔支出](docs/screenshots/record.webp) | ![流水的搜索、筛选和报销](docs/screenshots/ledger.webp) |

### 投资

- 集中展示股票、ETF、基金、债券、期权、加密货币和贵金属持仓，支持将多个账户组成投资组合。
- 资产详情页在价格走势中标注买卖点和平均成本。成本算法支持移动加权平均和先进先出，切换后重新计算已实现盈亏。
- 提供时间加权收益率、IRR、回撤、夏普、索提诺和卡玛比率等指标，支持与自选基准对比。
- 投资账户详情页展示现金、市值、当日盈亏、浮动盈亏、资产配置和各项持仓的盈亏。

| 持仓 | 资产 |
| --- | --- |
| ![全部持仓](docs/screenshots/holdings.webp) | ![单个资产的价格走势和持仓](docs/screenshots/asset.webp) |

### 行情预览

- 支持按名称或代码查询股票、ETF、基金、加密货币和贵金属，查看行情不会将标的加入账本。
- K 线周期从 5 分钟到月线，包含成交量和 5、10、20 周期均线，支持缩放、回溯和查看单根 K 线的价格。
- 图表打开期间每分钟刷新。国内场外基金以每日净值走势展示。

| 查找标的 | K 线 |
| --- | --- |
| ![持仓和标的目录](docs/screenshots/market.webp) | ![股票日 K 线，带成交量和均线](docs/screenshots/candles.webp) |

### 券商与交易所同步

- 支持通过 API Key 连接 Alpaca，通过 Flex 令牌连接盈透证券（IBKR）；通过 API Key 连接 Binance、OKX、Coinbase、Kraken、Bybit、Deribit、Kalshi 和 AX Exchange；通过会话密钥连接 Derive；通过账号登录连接 Betfair；通过公开地址连接 Hyperliquid、dYdX、Lighter、Polymarket 和以太坊钱包。应用与这些机构直接通信，仅读取数据。
- 首次同步成功后，应用打开期间自动更新账户。
- 成交、分红、利息和费用自动记录为流水，并计算已实现盈亏；可追溯的时间取决于各机构。后续同步仅添加新增内容。
- 自己两个账户之间的转账记为一笔转账。来源或去向未知的充值和提取不会自动入账，需在「待审核」中确认；概览会提示待确认的数量。
- 同步不会覆盖手动录入的内容。持仓存在差异时，由用户确认原因。

| 投资账户 | 券商同步 |
| --- | --- |
| ![投资账户的资产配置和各持仓盈亏](docs/screenshots/account.webp) | ![只读券商同步，已开启自动同步](docs/screenshots/broker-sync.webp) |

### 自动估值与汇率

- 自动获取美股、A 股、港股、伦敦、东京等市场的股票和 ETF，以及国内基金、贵金属和加密货币的价格，无需申请 API Key。
- 持仓市值、盈亏和净资产按最新价格计算。手动填写的价格在当日优先。
- 账本所用币种的汇率每日更新，也可手动设置。
- 缺少价格或汇率时会给出提示，不以估计值代替。
- 持有数量和金额不会发送给行情来源。

### 多币种

- 单个账户可持有多种货币，余额分别记录，合计显示的币种可配置。
- 付款时可优先使用余额充足的对应货币，也可按汇率折算为固定货币结算。
- 支持账户内换汇和跨账户换汇。到账金额按汇率估算，可修改为实际金额。
- 净资产和报表折算为本位币，投资收益中单独列示汇率变动的影响。

### 计划

- 账单页列出本月待付款项和订阅的年度费用，并识别尚未建立计划的周期性支出。
- 支持预算、周期记账、分期、贷款、存钱计划和信用卡账单。
- 目标页展示预计完成情况和每月所需金额。

| 预算 | 目标 |
| --- | --- |
| ![按分类的预算](docs/screenshots/budgets.webp) | ![目标进度与推算](docs/screenshots/goals.webp) |

### 退休与风险实验室

退休（FIRE）计划基于关联账户，综合考虑支出、通胀、费率、税，以及养老金、租金等收入。风险实验室提供：

- **蒙特卡洛模拟：** 基于 10,000 条路径，计算成功率和各年龄段的资产区间。
- **压力情景：** 退休第 1 年或第 5 年下跌 30%、连续两年下跌 30%、退休后十年实际收益为零。
- **收益顺序对比：** 比较相同跌幅发生在退休初期和第 5 年的结果。
- **敏感性分析：** 收益与支出、通胀与提取率两组对照。

计算在本机完成，结果不写入账本。

| 模拟结果 | 压力测试 |
| --- | --- |
| ![成功率和各年龄段的资产范围](docs/screenshots/risk-lab.webp) | ![大跌时机对比和敏感性表](docs/screenshots/risk-stress.webp) |

### 分析

- 提供支出、投资、净资产三个看板，包含消费日历、资金流向、持仓分布和净资产变动归因，面板可调整顺序或移除。
- 提供年度报告和多种分享模板。
- 提供 10 种桌面小组件，以及预算、账单和计划提醒。

| 支出 | 净资产 |
| --- | --- |
| ![支出看板](docs/screenshots/spending.webp) | ![净资产看板](docs/screenshots/net-worth.webp) |

### 数据导入

- 支持钱迹导出的 Excel、CSV、JSON，支付宝和微信账单，以及券商 CSV。
- 多个来源账户可对应到同一个应用内账户，加密货币可按数量记录。
- 导入时可填写账户的实际余额，差额记为余额调整，不计入收支。
- 自动识别并跳过已导入的流水。

### Agent 与自动识别

- 在电脑上，Agent 通过 MCP 接入，脚本通过 JSON API 接入。两者默认关闭，仅接受本机连接。
  详见 [Agent 与本机 API](docs/agent-api.md)（英文）。
- Android 付款页由本机的固定规则识别。未能识别的页面和 iPhone 截图可发送至用户配置的 OpenAI 兼容接口，
  包括局域网内的服务。此功能默认关闭。

### 隐私与共享

- 共享账本提供所有者、编辑者和查看者三种权限，每次改动均由发起设备签名。
- 支持 PIN 锁定、隐藏金额和可选的本机数据加密。
- 支持通过恢复码恢复身份，通过加密的 `.pennygrid` 备份恢复账本。
- 应用不含广告、统计分析和用户追踪。

行情和汇率来自公开数据源，可能延迟或缺失。离开设备的数据范围见[隐私政策](docs/privacy-policy.md)。

## 运行

装好 [Nix](https://nixos.org) 和 direnv 后，开发环境会提供所需工具链。构建 iOS 和 macOS 版还需要 Xcode。

```sh
direnv allow                  # 或者：nix develop

task dev-desktop -- --demo    # 原生窗口，带一年的虚构数据
task dev-desktop              # 使用自己的数据，存在 .dev-data/
task dev-web                  # 在浏览器里运行
task dev-ios                  # 在 iPhone 模拟器里运行
task dev-android              # 在 Android 模拟器里运行
```

所有 `dev-*` 任务都可以加 `--demo` 或 `--empty`，不会影响已保存的数据。

| 任务 | 作用 |
| --- | --- |
| `task test` | 在真实文档上跑无界面测试 |
| `task check` | `cargo check` 和 TypeScript 检查 |
| `task build-macos` | 带小组件的 macOS 应用 |
| `task build-ios` | 未签名的 iOS IPA |
| `task build-android` | Android APK |
| `task build-web` | 静态网站 |

## 自建中继

设备在同一网络时不需要中继。不在同一网络时，中继在两台同时在线的设备之间转发加密流量，不存储任何内容。

```sh
task build-relay -- wealth-relay
docker run -d --name wealth-relay --restart unless-stopped \
  -p 127.0.0.1:8787:8787 wealth-relay
```

前面需要一个反向代理，并配置公共机构签发的证书；不要把 8787 端口直接暴露到公网。以 Caddy 为例：

```
relay.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

使用其他代理时，要转发 WebSocket 升级请求和 `X-Forwarded-For`，按地址限流时取它的最后一项。

- 访问 `https://relay.example.com/health`，返回 `ok` 即表示正常。
- 只运行一个实例：两台设备要连到同一个进程才能相遇。
- 加上 `--invite-code CODE` 后，只有中继地址填为 `https://CODE@relay.example.com` 的应用才能接入。
- 放在 Cloudflare 后面时，加上 `--client-ip-header CF-Connecting-IP`，并且只接受来自 Cloudflare 的连接，否则任何人都能伪造这个请求头。
