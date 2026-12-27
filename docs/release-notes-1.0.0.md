# Pennygrid 1.0.0 Release Notes

Release date: 2026-12-14
Version: 1.0.0 (build 1)
Platforms: macOS, Web, iOS, Android

Pennygrid is a local-first personal finance ledger: daily bookkeeping, investment holdings, and net worth
live in the same double-entry book; by default it is stored only on the local device, and end-to-end encrypted sync is enabled only when multiple devices are needed.

## Highlights

- **Unified book**: five primitives—expense, income, transfer, trade, and adjustment—with all balances derived from postings;
  supports multi-currency accounts, FX rates, liabilities, and manually valued assets.
- **Local-first and sync**: the book is stored in a local Loro document; two devices can connect directly over the local network, or use a
  self-hosted or official relay when they are not on one network. Shared books distinguish Owner / Editor / Viewer.
- **Complete entry**: manual record, third-party ledger JSON/CSV/XLSX, Alipay/WeChat statements, broker CSV,
  Android accessibility capture confirmation, iOS screenshot OCR (optional reading by the user's own AI), Alpaca read-only sync.
- **Plans and investments**: recurring plans, installments, loans, saving plans, budgets, credit-card statements; buys and sells,
  dividends, fees, taxes, cost-basis switching, options/bonds/short selling, performance and benchmarks.
- **Analytics and decisions**: three editable panel subpages for spending/investment/net worth, an annual report with five sharing
  templates, goal progress, FIRE projection, Risk Lab stress testing, and Monte Carlo.
- **Security and data lifecycle**: recovery code, per-device key, signed commands, E2EE, optional app lock/
  biometrics/amount masking, local encryption at rest, encrypted `.pennygrid` backup, four-level deletion, Owner transfer.
- **Everyday efficiency**: data health checks and repair suggestions, full-text search and combined filters, bulk edit/reversal,
  10 read-only widgets, budget/statement/plan reminders, deep links, and shortcuts.

## Upgrade and migration

- This is the first official release; there is no legacy data to migrate.
- Switching devices or reinstalling: restore your identity with the 24-word recovery code, then restore the book from an encrypted `.pennygrid` backup;
  when either one is missing, follow the in-app prompts.
- Migrating from another bookkeeping app/Alipay/WeChat/brokers: select the file on the Import page, preview the mapping, enter the source ending
  balance, confirm the reconciliation, then submit. Repeated imports are identified by source fingerprint and will not be posted twice.
- For migration details and real-sample limitations, see [v1-migration-drill.md](v1-migration-drill.md).

## Known limitations

- **Real export formats not verified**: third-party ledger CSV/XLSX, Alipay, WeChat, and broker samples are currently synthetic
  fixtures; exact headers, column order, encoding, and amount conventions may change with app versions. You must verify in the preview
  before importing; unknown columns are shown, and unrecognized rows block submission.
- **What import does not cover**: statement images are not imported or synced; historical installment/recurring statements import only historical
  rows, and future plans must be created manually; shared books' members and permissions cannot be restored from a file.
- **Entry channels**: scraping of domestic bank/broker usernames and passwords is not supported. Android accessibility capture requires the user to manually
  enable the accessibility service; it only handles payment success pages of allowlisted apps and requires confirmation; the iOS screenshot entry point requires
  configuring a Shortcut first; reading by the user's own AI is off by default and sends data only to the endpoint the user configures.
- **Brokers and market data**: the broker API supports only Alpaca read-only; market data/FX rates come from public or unofficial
  sources and may be delayed, rate-limited, or missing; when missing, reports show a warning rather than guessing prices.
- **Sync**: devices must be on the same local network or have a working relay configured; background execution on mobile is limited by the OS,
  and updates made while offline are caught up on next launch. iOS asks for local network permission on first pairing. The official relay
  address requires an available production deployment and TLS; until then, use the local network or a self-hosted relay.
- **Platform scope**: this release was verified on macOS, Web, the iOS simulator, and the Android emulator/APK;
  Windows/Linux desktop was not part of this release verification. The Android RC uses a debug key, and iOS uses
  temporary simulator signing; store submission requires release certificates.
- **Language and scope**: v1 ships in Simplified Chinese and English, following the system language by default; multi-Profile, Addons,
  contribution limits/full tax reports, futures/derivatives, and securities lending are not supported.
- **Security trade-offs**: local encryption at rest is off by default and requires an extra unlock when enabled; if the PIN is forgotten, the
  recovery code/backup can restore access, but the recovery code and backup files themselves must be kept by the user.

## Verification and documentation

- Full regression, four-platform smoke tests, permissions and log audits: [release-checklist.md](release-checklist.md)
- Privacy policy: [privacy-policy.md](privacy-policy.md)
- Store materials and data safety form: [store-materials.md](store-materials.md)
- Migration drill: [v1-migration-drill.md](v1-migration-drill.md)
- Data health, search, and performance: [data-health-search-performance.md](data-health-search-performance.md)
- Security, lock, and encryption: [security-lock-encryption.md](security-lock-encryption.md)
- Backup, export, deletion, and transfer: [wealth-export-deletion-transfer.md](wealth-export-deletion-transfer.md)
- Entry channels across the four platforms: [android-capture.md](android-capture.md), [ios-capture.md](ios-capture.md), [broker-sync.md](broker-sync.md)
- Widgets, notifications, and shortcuts: [widgets-notifications-shortcuts.md](widgets-notifications-shortcuts.md)
