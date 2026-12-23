# wealth

A local-first personal finance app: the UI is [Native Shell](https://nsh.dev)
(TSX), and the ledger lives in Rust as signed Loro documents. One book holds
everyday spending, investment holdings and net worth together.

## What it does

- **Home**: net worth, accounts, opening balances, sync/relay state, permissions
  and a data-health card.
- **Record / Activity**: record expenses, income, transfers, trades and adjustments;
  edit, link refunds/reimbursements, reverse mistakes, search, filter and batch
  edit/reverse without deleting history.
- **Analytics**: spending, investment and net-worth dashboards, annual reports and
  share templates.
- **Plans**: recurring plans, installments, loans, saving plans, budgets and
  credit-card statements.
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
[`docs/release-notes-1.0.0.md`](../docs/release-notes-1.0.0.md).

## Layout

```text
App.tsx                  shell: sidebar on wide screens, tab bar on phones,
                         reminders and deep links
App.test.tsx             headless end-to-end tests (`nsh test`)
nsh.json                 app id, version and platform capabilities
src/
  state.ts               ledger snapshot, persistence and local security
  overview.tsx           net worth, accounts, identity/sync/relay/health
  record.tsx             the record form
  activity.tsx           ledger list, detail, search/filter and bulk actions
  plans.tsx              recurring plans, installments, loans, budgets, cards
  import.tsx             file import, mapping and reconciliation
  analytics.tsx          dashboards, reports and share templates
  reports.ts               report derivation
  investmentCharts.tsx   price history, return comparison, monthly returns,
                         realized gains and target weights
  priceHistory.ts        five years of daily closes, for the charts only
  brokerSync.tsx         read-only broker sync: session, import, positions, card
  alpaca.tsx, ibkr.tsx     one broker each: fetches it, as rows and positions
  capture.tsx            accessibility/OCR candidates awaiting confirmation
  backup.tsx             encrypted backup, deletion and ownership transfer
  security-view.tsx      PIN, biometrics and local encryption
  widgets-view.tsx       widgets and notification settings
  widgetFaces.ts         what each widget says, for the app and the native widgets
  links.ts               `pennygrid://` routes and shortcuts
ext/wealth-native/
  src/lib.rs             the `Wealth` native module
  src/ledger.rs          documents, commands, snapshots and imports
  src/crypto.rs          keys, epochs and AES-256-GCM
  src/security.rs        PIN, recovery and export wrapping
  src/sync.rs            LAN pairing and sync transport
  src/relay*.rs          optional store-and-forward relay
  src/import.rs          third-party ledger/Alipay/WeChat/broker parsers
  src/plan.rs            plan/occurrence materialization
  src/risk.rs            Risk Lab
  src/capture.rs         accessibility/OCR candidate handling
  src/widget.rs          encrypted widget snapshots
```

`app/ext/wealth-native` is an nshm: `#[native_module("wealth-native")]` registers
the `Wealth` module, and its TypeScript declarations are generated from the Rust
types into `app/.nsh/types/wealth-native.d.ts`, so `nsh check` type-checks TSX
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

Add `-- --empty` or `-- --demo` to a `dev-*` task to start every launch from an
empty ledger or from made-up data (`src/dev/`), apart from the data that
development runs keep. In a browser, reloading the page is a new launch.

The tasks run in the flake dev shell, which direnv loads from `.envrc`. The
same commands inside the dev shell:

```sh
nix develop
nsh run app                 # this machine's window (AppKit on macOS)
nsh run app --target web    # open the printed address in a browser
nsh run app --target ios    # the booted simulator, or the newest iPhone
nsh run app --target android
nsh test                    # headless: opens the app, presses, types, checks
nsh check                   # cargo check + TypeScript
nsh package app --target web  # a static site in app/.nsh/out/Pennygrid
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
- Persistence is in TSX (`src/state.ts`): after each change the app stores the
  snapshot in `Storage` (a file on desktop and phones, `localStorage` on the
  web) and merges anything another copy wrote. Rust module calls cannot reach
  `Storage`, so the module behaves the same on every host.
- Sync exchanges signed commands and encrypted updates. Shared books are
  end-to-end encrypted per epoch; an optional relay only stores opaque sealed
  packages.
- `app/nsh.json` uses the id `com.mslxl.pennygrid`; apps with one id share their
  data, so keep it stable across releases.

## Release

- [Release notes](../docs/release-notes-1.0.0.md)
- [Release checklist](../docs/release-checklist.md)
- [Migration drill](../docs/v1-migration-drill.md)
- [Privacy policy](../docs/privacy-policy.md)
