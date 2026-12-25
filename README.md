# wealth

A local-first personal finance app built with [Native Shell](https://nsh.dev)
and [Loro](https://loro.dev): the UI is TSX on NSH's native engine, and the
ledger is a set of signed Loro documents in Rust. Everyday spending, investment
holdings and net worth live in one double-entry book; devices sync directly or
through an optional relay, with end-to-end encryption.

## What it does

- **Home**: net worth, accounts, opening balances, sync/relay state, permissions
  and a data-health card.
- **Record / Activity**: record expenses, income, transfers, trades and adjustments;
  edit, link refunds/reimbursements, reverse mistakes, search, filter and batch
  edit/reverse without deleting history. Entries can name a payee and belong to an
  event such as a trip; any filtered list exports as CSV.
- **Analytics**: spending, investment and net-worth dashboards, annual reports and
  share templates.
- **Plans**: recurring plans, installments, loans, saving plans, budgets and
  credit-card statements; the bills view shows what is still due this month, what
  subscriptions cost a year, and regular payments without a plan.
- **Market**: search stocks, ETFs, funds, coins and metals and look at their candles
  (5 minutes to months) without adding them to the book.
- **Investments**: every holding on one page, a page per asset, portfolios of
  several accounts, and risk figures (Sharpe, Sortino, Calmar, drawdown).
- **Import**: third-party ledger JSON/CSV/XLSX, Alipay, WeChat and broker CSVs with preview,
  mapping, opening-balance reconciliation and duplicate detection.
- **Security and sync**: local identity and recovery code, signed commands,
  Owner/Editor/Viewer ACLs, end-to-end encryption, LAN pairing and an optional
  relay; PIN/biometrics, amount masking, encrypted `.pennygrid` backup, four-level
  deletion and ownership transfer.
- **External capture**: Android accessibility capture with user confirmation, iOS
  screenshot OCR through App Intents (optional BYOK cloud fallback), read-only
  Alpaca sync, widgets, reminders and deep links.

The app ships in Simplified Chinese and English; the language follows the system by default and can be changed on the Home screen. Known limitations and the v1 release scope are in
[`docs/release-notes-1.0.0.md`](docs/release-notes-1.0.0.md).

## Layout

```text
App.tsx                  shell: sidebar on wide screens, tab bar on phones,
                         reminders and deep links
App.test.tsx             headless end-to-end tests (`nsh test`)
nsh.json                 app id, version and platform capabilities
src/
  shell/                 the frame: navigation, pages, deep links, onboarding
  ui/                    shared controls: cards, pickers, icons, charts, theme
  data/                  ledger snapshot, persistence and settings storage
  i18n/                  language, and English for text the Rust side produces
  accounts/              account forms, settings, cards, banks and institutions
  transactions/          recording, the ledger list, categories, payees, events, file import and
                         accessibility/OCR candidates awaiting confirmation
  plans/                 recurring plans, bills, installments, loans, savings, budgets,
                         goals, retirement and the risk lab
  investments/           positions, asset pages, portfolios, the asset catalog and charts
  quotes/                exchange rates, prices and price history
  brokers/               read-only broker sync, one file per broker
  analytics/             dashboards, reports and share templates
  sharing/               identity, books, members, device sync and the relay
  settings/              security, backup and deletion, CSV export, language, data health
  widgets/               widgets, what they say, and reminders
  dev/                   the data of `--empty` and `--demo` runs
locales/                 UI text, one file per area
assets/                  icons of the app, banks, categories and flags
dev/run.sh               launches development runs (`dev-demo.tsx`, `dev-empty.tsx`)
android/capture/         accessibility capture and home-screen widgets
apple/widgets/           WidgetKit extension for iOS and macOS
ios/                     App Intents extension and the unsigned IPA build
flake.nix, nix/          toolchain, iOS simulator launcher, Android SDK/emulator
ext/wealth-native/
  src/lib.rs             the `Wealth` native module
  src/ledger.rs          the ledger: shared constants and entry points
  src/ledger/            one module per area: identity, ACL, commands, accounts,
                         transactions, plans, trades, prices, reports, imports
  src/crypto.rs          keys, epochs and AES-256-GCM
  src/security.rs        PIN, recovery and export wrapping
  src/sync.rs            LAN pairing and sync over libp2p
  src/discovery.rs       announcing and hearing of devices on the LAN
  src/history.rs         signatures over the Book's Loro history
  src/relay*.rs          optional relay between two online devices
  src/import.rs          third-party ledger/Alipay/WeChat/broker parsers
  src/plan.rs            plan/occurrence materialization
  src/risk.rs            Risk Lab
  src/capture.rs         accessibility/OCR candidate handling
  src/widget.rs          encrypted widget snapshots
```

`ext/wealth-native` is an nshm: `#[native_module("wealth-native")]` registers
the `Wealth` module, and its TypeScript declarations are generated from the Rust
types into `.nsh/types/wealth-native.d.ts`, so `nsh check` type-checks TSX
against the Rust signatures.

## Run it

From the repository root:

```sh
task dev-desktop  # a native window on this machine
task dev-web      # in a browser, with hot updates
task dev-ios      # boots an iPhone simulator, then runs on it
task dev-android  # starts the Android emulator if needed, then runs on it
task test         # headless tests on the real documents
task check        # cargo check + TypeScript
```

Development runs keep their data in `.dev-data` (phones and browsers: in the
app's own storage). To start from known data instead, pass one of these to any
`dev-*` task; each launch starts over (in a browser, so does reloading the
page), and the kept data is not touched:

```sh
task dev-desktop -- --empty   # an empty ledger, with the first-run guide
task dev-desktop -- --demo    # a year of made-up data (`src/dev/`)
```

The tasks run in the flake dev shell, which direnv loads from `.envrc`. The
same commands inside the dev shell:

```sh
nix develop
nsh run                 # this machine's window (AppKit on macOS)
nsh run --target web    # open the printed address in a browser
nsh run --target ios    # the booted simulator, or the newest iPhone
nsh run --target android
nsh test                    # headless: opens the app, presses, types, checks
nsh check                   # cargo check + TypeScript
nsh package --target web  # a static site in .nsh/out/Pennygrid
```

The dev shell provides `nsh`, Rust with the `wasm32-unknown-unknown`,
`aarch64-apple-ios*` and `*-linux-android` targets, the matching `wasm-bindgen`
CLI, clang/llvm-ar for wasm builds, the Android SDK with an emulator and system
image, JDK 21, and `task`. iOS builds use Xcode's toolchain and the simulator
runtime Apple ships; the flake checks for Xcode and `nix run .#ios-simulator`
boots it. Android's emulator is `nix run .#android-emulator`, which creates the
`wealth` AVD on first use.

Outside Nix the same tools work: install `nsh` from nsh.dev, Rust from rustup,
`wasm-bindgen-cli` 0.2.129 (the version NSH 0.7.2's web runtime links), the
Android SDK/NDK, and Xcode for iOS.

## Documents and persistence

- The Rust side keeps three Loro documents: a Profile (local identity, devices
  and book index), the active Book (accounts, postings, plans, instruments,
  prices, audit) and an ACL document for shared books. Every mutation is a
  signed command validated against the ACL and applied by a deterministic
  reducer; balances are always derived from postings.
- The latest snapshot and derived view cross the native boundary; TSX never
  holds a writable document.
- Persistence is in TSX (`src/data/state.ts`): after each change the app adds a
  small binary file with the new part of the documents' Loro history to
  `ledger/` in the app's data folder (the browser's private file system on the
  web), and takes in what another window added. Now and then one file with
  everything replaces the others. The files need no order: Loro applies updates
  in any order. The format is in `ext/wealth-native/src/ledger_file.rs`.
  `Storage` holds settings and caches; a ledger an earlier version kept there
  moves to the files at launch.
- Devices share one Loro history: each asks another for the updates it lacks
  and imports them. Every device signs what it writes
  (`ext/wealth-native/src/history.rs`), and an update is checked against the
  ACL in a copy of the Book before it is imported
  (`src/ledger/replica.rs`). Where concurrent changes break a rule of the Book,
  every device settles them the same way; for example, a reversal cancels the
  transaction as another device edited it.
- Direct sync (`src/sync.rs`) runs over libp2p with the device's ACL key as its
  identity. A new device joins with an eight-digit code: part of the address to
  look at and a one-time secret both sides prove with SPAKE2. Paired devices
  find each other as they announce themselves (`src/discovery.rs`: Bonjour on
  Apple platforms, `mdns-sd` elsewhere) or at their last address; the app never
  scans the network. While they are not on one network, the optional relay
  (`src/relay.rs`) carries the same encrypted connection between two devices
  that are both online; it stores nothing.
- Attachments are files in `attachments/`, named by the SHA-256 of their content.
  A device asks its peers for those its books name and it lacks, and checks them
  against their name.
- `nsh.json` uses the id `com.mslxl.pennygrid`; apps with one id share their
  data, so keep it stable across releases.

## Running a relay

`task build-relay -- IMAGE[:TAG]` builds the image (`ext/wealth-native/Dockerfile`).
The relay connects two devices that are online at the same time and stores
nothing, so it needs no volume. It speaks plain HTTP and WebSocket on port 8787
and needs a reverse proxy with a
certificate in front; do not publish its own port to the internet.

```
docker run -d --name wealth-relay --restart unless-stopped \
  -p 127.0.0.1:8787:8787 <image>
```

Caddy: `relay.example.com { reverse_proxy 127.0.0.1:8787 }`. nginx:

```
location / {
  proxy_pass http://127.0.0.1:8787;
  proxy_set_header X-Forwarded-For $remote_addr;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 120s;
}
```

The limits per address use the last `X-Forwarded-For` entry. Behind Cloudflare
that is Cloudflare itself: add `--client-ip-header CF-Connecting-IP`, and accept
connections from Cloudflare only, or anyone can write that header.
`https://relay.example.com/health` answers `ok`. Two devices only meet
in the same process, so run one instance. With `--invite-code CODE` only apps whose relay
address is `https://CODE@relay.example.com` get in. The certificate must be from
a public authority. `http://` addresses work only on this machine and on private
networks.

## Release

- [Release notes](docs/release-notes-1.0.0.md)
- [Release checklist](docs/release-checklist.md)
- [Migration drill](docs/v1-migration-drill.md)
- [Privacy policy](docs/privacy-policy.md)
