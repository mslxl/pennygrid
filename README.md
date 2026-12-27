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

Pennygrid keeps your spending, holdings and net worth in one double-entry book.
The book lives on your device and needs no account. Your devices can sync
directly with each other, or through an optional relay, always end-to-end
encrypted.

It runs on macOS, iOS, Android and the web, in English and Simplified Chinese,
with a Liquid Glass and a Classic theme, each in light and dark.

<p align="center">
  <img src="docs/screenshots/phone-overview.webp" width="23%" alt="Overview on iPhone">
  <img src="docs/screenshots/phone-record.webp" width="23%" alt="Recording an expense on iPhone">
  <img src="docs/screenshots/phone-spending.webp" width="23%" alt="Spending dashboard on iPhone">
  <img src="docs/screenshots/phone-asset.webp" width="23%" alt="One asset on iPhone">
</p>

## Features

### Everyday money

- Record expenses, income and transfers in many currencies, with categories,
  payees, discounts and attachments.
- Group entries into events, such as a trip.
- Track what is waiting to be reimbursed, and settle one expense, several or a
  whole event at once.
- Search, filter, edit in batches and export any filtered list as CSV. Mistakes
  are reversed, not erased.

| Record | Ledger |
| --- | --- |
| ![Recording an expense](docs/screenshots/record.webp) | ![The ledger with search, filters and reimbursements](docs/screenshots/ledger.webp) |

### Investments

- See all holdings on one page, group accounts into portfolios, and open any
  asset for its price history, cost and profit.
- Record trades, dividends, fees and taxes, including options, bonds and short
  positions.
- Measure performance with time-weighted return, IRR, drawdown, Sharpe, Sortino
  and Calmar, against a benchmark of your choice.
- Look up stocks, ETFs, funds, coins and metals, with candle charts, without
  adding them to the book.

| Holdings | Asset |
| --- | --- |
| ![All holdings](docs/screenshots/holdings.webp) | ![Price history and position of one asset](docs/screenshots/asset.webp) |

### Analytics

- Dashboards for spending, investments and net worth, with panels you can
  arrange or remove.
- An annual report with templates for sharing.

| Spending | Net worth |
| --- | --- |
| ![Spending dashboard](docs/screenshots/spending.webp) | ![Net-worth dashboard](docs/screenshots/net-worth.webp) |

### Planning

- Budgets, recurring entries, installments, loans, saving plans and credit-card
  statements.
- A bills view of what is still due this month and what subscriptions cost a year.
- Goals, retirement (FIRE) projections, and a Risk Lab with stress tests and
  Monte Carlo simulation.

| Budgets | Goals |
| --- | --- |
| ![Budgets by category](docs/screenshots/budgets.webp) | ![Goals with projected progress](docs/screenshots/goals.webp) |

### Getting data in

- Import Alipay and WeChat statements, broker CSV, and JSON, CSV or XLSX from
  other ledgers, with a preview, account mapping and duplicate detection.
- Sync Alpaca and Interactive Brokers accounts, read-only.
- Capture payments through Android accessibility or iOS screenshot recognition.
  Nothing is posted until you confirm it.
- Let agents such as Claude Code and Codex read the book and record entries over
  MCP, or scripts over a JSON API, on the same computer. What they write waits
  for your approval by default. See [Agents and the local API](docs/agent-api.md).
- Home-screen widgets, reminders and `pennygrid://` links.

### Privacy and sharing

- Share a book with other people as Owner, Editor or Viewer. Every change is
  signed by the device that made it.
- Lock the app with a PIN or biometrics, mask amounts, and optionally encrypt
  the data on the device.
- Restore your identity with a recovery code, and your book from an encrypted
  `.pennygrid` backup.

Market prices and exchange rates come from public sources and can be late or
missing. See the [privacy policy](docs/privacy-policy.md) for what leaves the device.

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
