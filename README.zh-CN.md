<div align="center">

<img src="assets/icon/macos.png" width="112" alt="拾格图标">

# 拾格 Pennygrid

**本地优先的账本，日常收支、投资和净资产都记在一处。**

[English](README.md) · 简体中文

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.webp">
  <img src="docs/screenshots/overview.webp" width="820" alt="总览：净资产、待报销、预算和一年走势">
</picture>

</div>

拾格把日常收支、投资持仓和净资产记在同一本复式账里。账本存在你自己的设备上，无需注册账号。
多台设备可以直接同步，也可以经由可选的中继同步，全程端到端加密。

支持 macOS、iOS、Android 和网页，界面有简体中文和英文，提供 Liquid Glass 和经典两套主题，
均有浅色和深色。

<p align="center">
  <img src="docs/screenshots/phone-overview.webp" width="23%" alt="iPhone 上的总览">
  <img src="docs/screenshots/phone-record.webp" width="23%" alt="在 iPhone 上记一笔">
  <img src="docs/screenshots/phone-spending.webp" width="23%" alt="iPhone 上的支出看板">
  <img src="docs/screenshots/phone-asset.webp" width="23%" alt="iPhone 上的单个资产">
</p>

## 功能

### 日常记账

- 记录支出、收入和转账，支持多币种、分类、商家、优惠和附件。
- 把一次旅行之类的流水归入同一个事件。
- 跟踪待报销的支出，可以单笔、多笔或按整个事件一次结清。
- 搜索、筛选、批量编辑，筛选结果可导出为 CSV。记错的流水用冲销更正，不会抹掉历史。

| 记一笔 | 流水 |
| --- | --- |
| ![记录一笔支出](docs/screenshots/record.webp) | ![流水的搜索、筛选和报销](docs/screenshots/ledger.webp) |

### 投资

- 在一页里查看全部持仓，把多个账户组成投资组合，点开任一资产可看价格走势、成本和盈亏。
- 记录买卖、分红、费用和税，也支持期权、债券和卖空。
- 用时间加权收益率、IRR、回撤、夏普、索提诺和卡玛比率衡量表现，并与自选基准对比。
- 查询股票、ETF、基金、加密货币和贵金属的 K 线，无需先加入账本。

| 持仓 | 资产 |
| --- | --- |
| ![全部持仓](docs/screenshots/holdings.webp) | ![单个资产的价格走势和持仓](docs/screenshots/asset.webp) |

### 分析

- 支出、投资、净资产三个看板，面板可以调整顺序或移除。
- 年度报告，附带多种分享模板。

| 支出 | 净资产 |
| --- | --- |
| ![支出看板](docs/screenshots/spending.webp) | ![净资产看板](docs/screenshots/net-worth.webp) |

### 计划

- 预算、周期记账、分期、贷款、存钱计划和信用卡账单。
- 账单页列出本月还有哪些要付，以及订阅一年花多少钱。
- 目标、退休（FIRE）推算，以及带压力测试和蒙特卡洛模拟的风险实验室。

| 预算 | 目标 |
| --- | --- |
| ![按分类的预算](docs/screenshots/budgets.webp) | ![目标进度与推算](docs/screenshots/goals.webp) |

### 数据录入

- 导入支付宝和微信账单、券商 CSV，以及其他记账软件的 JSON、CSV、XLSX，支持预览、账户映射和查重。
- 只读同步 Alpaca 和盈透证券（IBKR）账户。
- 通过 Android 无障碍服务或 iOS 截图识别抓取付款信息，经你确认后才会入账。
- 让 Claude Code、Codex 等 Agent 通过 MCP 查账、记账，脚本可用 JSON API，仅限本机访问。默认经你审核后才会入账，见 [Agent 与本机 API](docs/agent-api.md)（英文）。
- 桌面小组件、提醒和 `pennygrid://` 链接。

### 隐私与共享

- 与他人共享账本，权限分为所有者、编辑者和查看者。每次改动都由发起的设备签名。
- 用 PIN 或生物识别锁定应用，隐藏金额，还可以选择加密本机数据。
- 用恢复码找回身份，用加密的 `.pennygrid` 备份恢复账本。

行情和汇率来自公开数据源，可能延迟或缺失。哪些数据会离开设备，见[隐私政策](docs/privacy-policy.md)。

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
