# Store Materials and Submission Notes

Applies to Pennygrid 1.0.0 (build 1). The copy can be pasted directly into App Store Connect and
Google Play Console; fields with `<...>` are filled in by the publisher according to the actual
account. The privacy policy text is in [privacy-policy.md](privacy-policy.md), and the
accessibility service description is in
[play-accessibility-compliance.md](play-accessibility-compliance.md).

## Basic Information

- App name: **Pennygrid** (Simplified Chinese: **拾格**)
- Subtitle (App Store, ≤30 characters): **Local-first double-entry bookkeeping and investment ledger**
- Short description (Google Play, ≤80 characters): **Local-first double-entry bookkeeping, investment holdings, and net worth, with encrypted sync and accessibility capture.**
- Category: Finance
- Price: Free (no in-app purchases, no ads)
- Age rating: 4+ / Everyone (no gambling, adult content, or user-generated content)
- Supported languages: Simplified Chinese and English
- Version: 1.0.0 (build 1)
- Privacy policy URL: `<hosted privacy-policy.md URL>`
- Support URL: `<developer support page or email>`
- Copyright: `<publisher name>`

## Full Description

Pennygrid is a local-first personal finance ledger that brings everyday record-keeping, investment
holdings, and net worth into a single set of double-entry books.

- **One book, everything derived**: Expenses, income, transfers, transactions, and adjustments
  are all double-entry postings; account balances, credit-card statements, budget execution, and
  net worth are derived from the activity list, not stored as a separate balance.
- **Local-first**: There is no account system, and the book stays on the device by default;
  optional direct device-to-device sync is end-to-end encrypted. You can restore on a new device
  with a recovery code and encrypted `.pennygrid` backups.
- **Investment and net worth**: Stocks, funds, bonds, options, short selling, dividends, fees, and
  taxes, with manual prices or read-only broker sync; cost basis, corporate actions, and
  investment performance are presented separately.
- **Plans and goals**: Recurring plans, merchant/statement installments, loans, saving plans,
  budgets, goals, and FIRE projections; due items are posted only after the user confirms them.
- **Multiple input methods**: Manual entry, third-party ledger JSON/CSV/XLSX, Alipay/WeChat statements, and
  broker CSV; Android accessibility capture and iOS screenshot OCR only create
  pending-confirmation records, which are written only after confirmation.
- **Understandable data**: Data health checks list reference, balance, FX rate, price, and
  permission issues; the activity list supports combined filters, batch edits, and reversals,
  with the original records preserved.
- **Privacy by default**: No ads and no analytics SDKs; accessibility capture does not click or
  connect to the network; cloud parsing is off by default and uses the user's own endpoint and
  key.

## Keywords (App Store, ≤100 characters)

bookkeeping,ledger,double-entry,net worth,investment,holdings,budget,finance,import,multi-currency,privacy

## Screenshots and Promotional Art

Prepare 6 phone screenshots in the following order (for Android, produce separate 16:9 and 9:16
sets; tablet and desktop use scaled-up versions of the same interface):

1. Home: net worth, total assets/total liabilities, account overview.
2. Record: amount, account, category, date, and note.
3. Activity: search box, filter panel, batch selection, and reversal entry point.
4. Investment: holdings, cost, valuation, and performance.
5. Plans and budgets: recurring plans, budget execution, or FIRE projection.
6. Data health and security: health check results, app lock, or encrypted backup card.

Promotional art (Feature Graphic, 1024×500) copy: **One set of double-entry books for everyday
finances and investments**.

Screenshots must not show real account numbers, real broker keys, or identifiable personal
amounts; use demo ledger data.

## Google Play Data Safety Form

- **Does the developer collect or share data**: Yes (only optional relay sync metadata; book
  content does not leave the device unless the user actively syncs or exports).
- **Types of data collected**:
  - User ID: member/device identifiers for shared books, anonymous email identifiers; used for
    app functionality and sync; optional; end-to-end encrypted at the application layer during
    transmission; not shared with third parties; cannot be deleted (the anonymous identifier
    becomes invalid when the book is deleted).
  - Financial info: book content is stored only on the device; the relay stores only ciphertext,
    which the developer cannot read, so it is filed as "not collected", with the optional relay
    noted in the description.
- **Not collected**: Location, contacts, SMS, photos/videos (screenshots are OCR'd on-device),
  microphone, health, browsing history, advertising ID.
- **Security practices**: Book sync content is end-to-end encrypted (AES-256-GCM); the optional
  relay stores only ciphertext; users can export and delete data; the app does not integrate
  third-party crash SDKs.
- **Deletion**: The app provides four levels of deletion; uninstalling deletes on-device data.
  Relay ciphertext is retained in a 30-day offline queue or cleaned up when the book is deleted.
- **Encryption in transit note**: The sync payload itself is end-to-end encrypted. When the
  official relay provides services externally, TLS must be terminated at the front-end proxy;
  for self-hosted relays, the transport layer is the operator's responsibility. Before
  submission, confirm that TLS is enabled in production, then check "Encrypted in transit".

## App Store App Privacy

- **Data used for tracking**: None.
- **Data linked to the user**: None (there are no accounts; device/member IDs are used only
  within shared books).
- **Data not linked to the user**: None.
- **Not collected**: Contact info, health, financial (on-device), location, sensitive info,
  contacts, user content (screenshots processed on-device), browsing history, search history,
  identifiers, usage data, diagnostics.
- **Privacy policy URL**: The address filled in above.

## Review Notes

- The app does not require login or a test account; a local book is created on first launch.
- **Android accessibility service**: Used only for accessibility capture after the user actively
  enables it. The service declares `android:isAccessibilityTool="false"`, reads only the
  success-page text of allowlisted payment apps, and does not click, input, take screenshots, or
  connect to the network; pages only generate pending-confirmation records, which are posted only
  after the user taps "Confirm record". Review path: Import → Accessibility capture →
  Enable system accessibility service → Open the test page. The in-repo
  `com.mslxl.pennygrid.capturetest` is only an automated test fixture and is not distributed with
  the release build.
- **iOS screenshot record-keeping**: Receives images actively captured by the user via App
  Intents / Shortcuts, and runs Vision OCR on-device; BYOK cloud parsing is off by default and
  requires the user to enter their own endpoint and Key.
- **LAN sync (iOS)**: Connects to devices on the same LAN only when the user brings an invitation
  code to another device and taps "Join"; `NSLocalNetworkUsageDescription` explains the
  purpose, and the app does not scan unrelated devices.
- **Broker sync**: Requires the user's own Alpaca read-only API Key, and can be left unconfigured
  during review.
- The app has no in-app purchases, no ads, no accounts, and does not include gambling or
  cryptocurrency trading features.

## To Be Provided by the Publisher Before Release

- Android upload key (`nsh package --target android --keystore ...`) and Play account.
- Apple Developer Team, distribution certificate, and App Store Connect record.
- Public URLs for the privacy policy and support pages.
- Production address and TLS termination for the official relay (if the official relay is
  enabled); if not using the official relay, you can switch to a self-hosted address and explain
  it in the copy.
