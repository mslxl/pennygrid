<div align="center">

<img src="assets/icon/macos.png" width="112" alt="Pennygrid icon">

# Pennygrid

**A local-first ledger for everyday spending, investments and net worth.**

English · [简体中文](README.zh-CN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.webp">
  <img src="docs/screenshots/overview.webp" width="820" alt="Overview: net worth, reimbursements, budget and the trend over a year">
</picture>

</div>

Pennygrid is a local-first personal finance app. It records everyday income and
spending, investments, and assets and liabilities in one double-entry book, and derives
net worth, budgets and reports from it.

The book is stored on the user's device, and no account is required. Devices sync
directly or through an optional relay, with end-to-end encryption.

<p align="center">
  <img src="docs/screenshots/phone-overview.webp" width="23%" alt="Overview on iPhone">
  <img src="docs/screenshots/phone-record.webp" width="23%" alt="Recording an expense on iPhone">
  <img src="docs/screenshots/phone-spending.webp" width="23%" alt="Spending dashboard on iPhone">
  <img src="docs/screenshots/phone-asset.webp" width="23%" alt="One asset on iPhone">
</p>

## Highlights

- **One book.** Spending, investments, assets and liabilities share a double-entry book.
  Fund purchases and card repayments are recorded as transfers between accounts, and
  reimbursements are not counted as income.
- **Local-first with encrypted sync.** Devices connect directly or through a relay that
  can be self-hosted. Shared books use the same end-to-end encryption.
- **Agent access with review.** Claude Code, Codex and other MCP clients can query the
  book and submit entries. By default, submissions are recorded only after approval.
- **Payment capture.** Payment pages of Alipay, WeChat Pay and major Chinese banks are
  recognized on Android, and screenshots are read on iPhone by a user-configured AI
  service. Results fill in the entry form for confirmation.
- **Data import.** Qianji, Alipay, WeChat and broker statements are supported, with
  account mapping and a review of the resulting balances before anything is written.
- **Automatic valuation.** Market prices and exchange rates are fetched automatically and
  applied to holdings and net worth.
- **Multi-currency accounts.** An account can hold several currencies with separate
  balances and a configurable settlement currency.
- **Retirement planning.** FIRE projections are complemented by the Risk Lab, with Monte
  Carlo simulation, stress scenarios and sensitivity analysis.

Pennygrid runs on macOS, iOS, Android and the web, in English and Simplified Chinese.
Liquid Glass and Classic themes are available, each in light and dark.

## Features

### Everyday money

- Entries support subcategories, payees, discounts and attachments.
- Expenses can be marked for reimbursement and settled individually, in batches or by
  event. Partial reimbursement is supported.
- Events group entries across categories, such as a trip or a move.
- Entries can be excluded from income and spending totals, from budgets, or from both.
  Accounts can be excluded from total assets.
- Entries can be searched, filtered, edited in batches and exported as CSV. Deleted
  entries stop counting, and their history is preserved.

| Record | Ledger |
| --- | --- |
| ![Recording an expense](docs/screenshots/record.webp) | ![The ledger with search, filters and reimbursements](docs/screenshots/ledger.webp) |

### Investments

- Stocks, ETFs, funds, bonds, options, crypto and metals are listed on one page, and
  accounts can be grouped into portfolios.
- Asset pages show trades and average cost on the price chart. The cost basis can be
  switched between moving average and FIFO, and realized profit is recalculated.
- Performance metrics include time-weighted return, IRR, drawdown, Sharpe, Sortino and
  Calmar, with comparison against a selected benchmark.
- Account pages show cash, market value, daily and unrealized profit, allocation, and
  profit by holding.

| Holdings | Asset |
| --- | --- |
| ![All holdings](docs/screenshots/holdings.webp) | ![Price history and position of one asset](docs/screenshots/asset.webp) |

### Market

- Stocks, ETFs, funds, crypto and metals can be looked up by name or code. Viewing an
  asset does not add it to the book.
- Candle charts range from five-minute to monthly intervals, with volume and 5, 10 and
  20-period moving averages. Zooming, scrolling back and per-candle details are supported.
- Open charts refresh every minute. Mainland China open-end funds are shown as a daily
  net-value line.

| Search | Candles |
| --- | --- |
| ![Holdings and the market directory](docs/screenshots/market.webp) | ![Daily candles of a stock with volume and moving averages](docs/screenshots/candles.webp) |

### Broker and exchange sync

- Alpaca is connected with an API key and Interactive Brokers with a Flex token; Binance,
  OKX, Coinbase, Kraken, Bybit, Deribit, Kalshi and AX Exchange with an API key; Derive with
  a session key; Betfair with its login; Hyperliquid, dYdX, Lighter, Polymarket and
  Ethereum wallets with a public address. The app connects to them directly and only reads data.
- After the first successful sync, accounts are updated automatically while the app is
  open.
- Trades, dividends, interest and fees are recorded as entries with their realized gains, as
  far back as each institution provides them. Later syncs add only new activity.
- A transfer between two of the user's own accounts is recorded as one transfer. Deposits
  and withdrawals with an unknown other side are not recorded until the user confirms what
  they were on the Review page; the dashboard shows how many are waiting.
- Manual entries are not overwritten. Differences in holdings are asked about.

| Investment account | Broker sync |
| --- | --- |
| ![An investment account with its allocation and profit by holding](docs/screenshots/account.webp) | ![Read-only broker sync with automatic sync turned on](docs/screenshots/broker-sync.webp) |

### Prices and exchange rates

- Prices are fetched automatically for stocks and ETFs on exchanges including the US,
  mainland China, Hong Kong, London and Tokyo, and for mainland China funds, precious
  metals and crypto. No API key is required.
- Market value, profit and net worth are calculated from the latest price. A manually
  entered price takes precedence on its day.
- Exchange rates of the currencies in the book are updated daily and can also be set
  manually.
- Missing prices and rates are indicated and are not estimated.
- Quantities and amounts are not sent to price sources.

### Multi-currency

- An account can hold several currencies with separate balances. The currency of its total
  is configurable.
- Payments can be charged in the currency of the purchase when its balance is sufficient,
  or converted to a fixed currency at the exchange rate.
- Currency exchange is supported within and between accounts. The amount received is
  estimated from the exchange rate and can be adjusted.
- Net worth and reports are converted to the base currency. The contribution of exchange
  rates to investment returns is shown separately.

### Planning

- The bills view lists payments due this month and the yearly cost of subscriptions, and
  identifies recurring payments that have no plan.
- Budgets, recurring entries, installments, loans, saving plans and credit-card statements
  are supported.
- Goals show projected completion and the required monthly contribution.

| Budgets | Goals |
| --- | --- |
| ![Budgets by category](docs/screenshots/budgets.webp) | ![Goals with projected progress](docs/screenshots/goals.webp) |

### Retirement and the Risk Lab

Retirement (FIRE) plans are based on linked accounts and take into account spending,
inflation, fees, tax, and income such as pensions and rent. The Risk Lab provides:

- **Monte Carlo simulation:** success rate and the range of outcomes by age, from 10,000
  paths.
- **Stress scenarios:** a 30% decline in the first or fifth year of retirement, a 30%
  decline in two consecutive years, and ten years of zero real return.
- **Sequence-of-returns comparison:** the same decline at retirement and in the fifth year.
- **Sensitivity analysis:** return against spending, and inflation against withdrawal rate.

Calculations run on the device, and results are not written to the book.

| Simulation | Stress tests |
| --- | --- |
| ![Success rate and the range of outcomes by age](docs/screenshots/risk-lab.webp) | ![Crash timing compared, and the sensitivity grid](docs/screenshots/risk-stress.webp) |

### Analytics

- Dashboards cover spending, investments and net worth, including a spending calendar,
  money flow, a holdings map and the attribution of net-worth changes. Panels can be
  rearranged or removed.
- An annual report is available with several templates for sharing.
- Ten home-screen widgets are provided, with reminders for budgets, bills and plans.

| Spending | Net worth |
| --- | --- |
| ![Spending dashboard](docs/screenshots/spending.webp) | ![Net-worth dashboard](docs/screenshots/net-worth.webp) |

### Data import

- Supported sources are Qianji exports (Excel, CSV and JSON), Alipay and WeChat
  statements, and broker CSV files.
- Several source accounts can be mapped to one account, and crypto can be recorded by
  quantity.
- Actual account balances can be entered during the import. Differences are recorded as
  adjustments and are not counted as income or spending.
- Entries that have already been imported are detected and skipped.

### Agents and automatic capture

- On computers, agents connect over MCP and scripts over a JSON API. Both are off by
  default and accept connections from the same computer only. See
  [Agents and the local API](docs/agent-api.md).
- On Android, payment pages are recognized on the device by fixed rules. Unrecognized
  pages and iPhone screenshots can be sent to a user-configured OpenAI-compatible
  endpoint, including one on the local network. This is off by default.

### Privacy and sharing

- Shared books have Owner, Editor and Viewer roles. Every change is signed by the device
  that made it.
- A PIN lock, amount masking and optional encryption of local data are available.
- Identities are restored with a recovery code, and books from encrypted `.pennygrid`
  backups.
- The app contains no advertising, analytics or tracking.

Market prices and exchange rates come from public sources and may be delayed or
unavailable. The [privacy policy](docs/privacy-policy.md) describes which data leaves the
device.

## Run it

With [Nix](https://nixos.org) and direnv, the development shell provides the
toolchain. iOS and macOS builds also need Xcode.

```sh
direnv allow                  # or: nix develop

task dev-desktop -- --demo    # a native window with a year of made-up data
task dev-desktop              # your own data, kept in .dev-data/
task dev-web                  # in a browser
task dev-ios                  # in an iPhone simulator
task dev-android              # in an Android emulator
```

`--demo` and `--empty` work with every `dev-*` task and leave your kept data
alone. The demo data itself is in Chinese.

| Task | Result |
| --- | --- |
| `task test` | Headless tests on the real documents |
| `task check` | `cargo check` and TypeScript |
| `task build-macos` | macOS app with its widgets |
| `task build-ios` | Unsigned iOS IPA |
| `task build-android` | Android APK |
| `task build-web` | Static site |

## Running a relay

Devices on the same network do not need a relay. Elsewhere, it passes encrypted
traffic between two devices that are online at the same time, and stores nothing.

```sh
task build-relay -- wealth-relay
docker run -d --name wealth-relay --restart unless-stopped \
  -p 127.0.0.1:8787:8787 wealth-relay
```

Put a reverse proxy with a publicly trusted certificate in front, and do not
expose port 8787 to the internet. With Caddy:

```
relay.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

Other proxies must pass WebSocket upgrades and `X-Forwarded-For`, whose last
entry is used for the limits per address.

- `https://relay.example.com/health` answers `ok` when it works.
- Run a single instance: two devices only meet in the same process.
- `--invite-code CODE` admits only apps whose relay address is
  `https://CODE@relay.example.com`.
- Behind Cloudflare, add `--client-ip-header CF-Connecting-IP` and accept
  connections from Cloudflare only, or anyone can forge that header.
