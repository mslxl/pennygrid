# v1.0.0 Release Checklist

Version: Wealth 1.0.0 (build 1)
Check date: 2026-12-14
Build source: worktree `rea-qianji-apk-analysis`, commit baseline `ff30b22` plus this milestone's changes
(uncommitted).

This checklist records the verification results and sign-off status of the v1.0.0 internal release
candidate. Official store submission still requires the accounts, certificates, and hosted resources in
Section 6.

## 0. v1 Release Conclusion

- **Quality gates**: build, ledger golden, four-platform e2e, security/sync, import, performance, and
  documentation all pass (Section 3).
- **P0/P1**: no unresolved P0/P1. Two issues found during the build—the filter card pushing activity rows
  off screen, and LAN pairing under VPN/fake-IP first connecting to an unreachable address—were fixed in
  #61/#62 and covered by the full regression listed in this checklist.
- **Migration drill**: Qianji JSON/CSV/XLSX, Alipay, WeChat, and broker A-share/HK/US synthetic samples
  all pass; differences with real samples are recorded in
  [v1-migration-drill.md](v1-migration-drill.md).
- **Four-platform RC**: Web, macOS, iOS simulator, and Android APK install/launch pass (Section 2).
- **Known limitations**: see [release-notes-1.0.0.md](release-notes-1.0.0.md).
- **Conclusion**: the internal v1 release candidate passes. Official store submission depends on the
  publisher providing the Section 6 resources and on sign-off by the release owner.

## 1. Versions and Artifacts

| Platform | Command | Artifact | SHA-256 |
| --- | --- | --- | --- |
| Web | `just web-build` | `app/.nsh/out/Wealth/` (19.0 MB) | `index.html`: `8bfa0ce9e3ba834a038a586dc6d68e56f6dec941835807f7a5537c1989fa447e` |
| macOS | `nix develop -c bash -lc 'cd app && nsh package --target macos'` | `app/.nsh/out/Wealth.app` | `Contents/MacOS/Wealth`: `6f7de63ed6159e5967bbb376aebc04b1166f03d6cd58deb38297eb31508bb39d` |
| Android | `just android-package` | `app/.nsh/out/Wealth.apk` (67 MB, arm64-v8a + armeabi-v7a) | `93db40d93e437588cdffcd0a24b7afceca91b1a0c286eb5a6e12a1858bb59c8a` |
| iOS (simulator) | `cd app && nsh package --target ios-simulator -o .nsh/out/ios` (`DEVELOPER_DIR` points to Xcode) | `app/.nsh/out/ios/Wealth.app` | `Wealth`: `17f6b4413730b5cb7b47ac4c7ed061d60624cbdae3802b5a168e2d66a6e2d7dd` |

- The version number comes from `app/nsh.json`: `1.0.0`, build `1`.
- Android is currently signed with a debug key (the build output has a warning). It must be repackaged
  with a release key before uploading to Play.
- The iOS simulator package is ad-hoc signed; submitting to the App Store requires an Apple Developer
  certificate and provisioning profile.

## 2. Four-Platform Smoke

| Platform | Steps | Result |
| --- | --- | --- |
| Web | Serve `app/.nsh/out/Wealth/` from a local static server, request `/` and `/manifest.webmanifest`, and verify all 6 local assets referenced by `index.html` exist | 200, no missing assets |
| macOS | `open -g -n app/.nsh/out/Wealth.app` (background, without stealing focus), process stayed alive for 53 seconds then exited | Launched successfully, process stable |
| iOS | Install `.nsh/out/ios/Wealth.app` in the simulator, `simctl launch`, take a screenshot and run Vision OCR | Home screen shows "Net worth", "¥0.00", "My books" |
| Android | Install the APK in a headless emulator, explicitly launch `AppActivity` (cold start 244ms), read the home screen with uiautomator and open record/activity/analytics/plan/import in sequence | Home screen shows "Net worth", "¥0.00", "My books"; each page renders, process stays alive, no crash/ANR |

## 3. Functional and Data Drills

| Drill | Command | Result |
| --- | --- | --- |
| Encrypted backup export/restore | `nsh test --filter "encrypted .wealth backup"` | 1 passed |
| Owner transfer | `nsh test --filter "transfers ownership"` | 1 passed |
| Local copy and book deletion | `nsh test --filter "deletes a local copy"` | 1 passed |
| Full Rust | `cargo test` | 171 passed, 4 release benchmarks ignored |
| Full UI | `nsh test` | 238 tests: 234 passed, 0 failed, 4 skipped |
| Type/build check | `nsh check` | Passed |
| Performance gate | `cargo test --release -- --ignored --nocapture` (best of three isolated runs) | Cold start 1.339s (+8.3% vs. 1.236s last round, within 10%), 100k-row import 0.400s, 1000-operation sync 0.945s, Risk Lab 0.041s; all four below their absolute targets |
| Migration sample validation | `python3 -I .scratch/personal-finance/samples/validate.py` | 15 Qianji, 9 Alipay, 9 WeChat, 6 A-share, and 7 HK/US rows; XLSX package valid |
| Migration parsing/ingestion | `cargo test import::tests`, `cargo test broker_import`, `nsh test --filter import` | 46 unique statements, 2 books; opening-balance back-calculation, reconciliation, refund linkage, multi-currency bucketing, and duplicate-import idempotency pass |

For the boundaries of four-level deletion, the backup package format, and Owner transfer details, see
[wealth-export-deletion-transfer.md](wealth-export-deletion-transfer.md). For the migration matrix, key
semantics, and differences with real samples, see [v1-migration-drill.md](v1-migration-drill.md).

### 3.1 Milestone Gate Coverage

| Milestone | Gate evidence |
| --- | --- |
| M0 Foundations and data layer | `ledger::tests` integer amounts, double-entry balance, snapshot/restore golden; `nsh check` crate build |
| M1 Local book and manual entry | e2e and balance-derivation assertions for expense/income/transfer/repayment/refund/reimbursement/opening/FX |
| M2 Identity, signing, ACL, E2EE | identity recovery, role matrix, read-only rejection, epoch rotation, local encrypted storage tests |
| M3 Dual-device direct-connection P2P | `pairs two devices over the LAN and converges their edits`; 1000 mixed-operation convergence benchmark |
| M4 Shared book and permissions | invitation/join/revoke/expiry, Viewer read-only, member adding device, cross-book and audit tests |
| M5 Relay and offline catch-up | relay capability, rate limiting/errors, on-disk ciphertext only, 1000-operation sync benchmark |
| M6 Import and migration | `import::tests`, broker submission, import e2e, 100k-row parsing benchmark, [migration drill](v1-migration-drill.md) |
| M7 Plans, installments, loans, statements, budgets | occurrence idempotency, installment settlement, loan amortization, credit-card statement, budget actuals e2e |
| M8 Investment core | buy/sell/dividend/withholding tax/fees/cash bucket/holding derivation and missing-price warning e2e |
| M9 Advanced investment | cost basis switching, stock split, short selling, options, bonds, TWR tests |
| M10 Analytics and reports | spending/investment/net worth report golden, methodology warnings, dashboard persistence, annual report and five share templates |
| M11 Goals, FIRE, Risk Lab | goal progress, FIRE projection, reproducible Monte Carlo, Risk Lab benchmark |
| M12 External capture channels | Android accessibility capture confirmation, iOS OCR/BYOK, Alpaca read-only sync and error handling |
| M13 Widgets, notifications, and shortcuts | 10 widget snapshots, amount masking, do-not-disturb reminders, deep links |
| M14 Secure recovery and data lifecycle | PIN/biometrics, encrypted `.wealth` round trip, four-level deletion, Owner transfer |
| M15 Hardening and v1 | data health, search filters, bulk operations, performance gate, four-platform packaging, and the full regression in this section |

## 4. Permissions and Privacy Review

The Android APK's actually declared permissions (`apkanalyzer manifest permissions`):

| Permission | Purpose | Notes |
| --- | --- | --- |
| `INTERNET` | Device sync, optional relay, broker read-only sync, BYOK | No background upload |
| `ACCESS_NETWORK_STATE` | Determine whether the network is available | Does not read network content |
| `POST_NOTIFICATIONS` | Budget/statement/plan reminders | Requested only when the user enables reminders |

- The accessibility service `CaptureService` uses the system `BIND_ACCESSIBILITY_SERVICE`; the user must
  manually enable it in system settings; for its purpose and boundaries see
  [play-accessibility-compliance.md](play-accessibility-compliance.md).
- The iOS `Info.plist` declares `NSLocalNetworkUsageDescription` (LAN device pairing) and does not declare
  camera, photo library, microphone, location, contacts, or other purposes, because the app does not access
  these resources; network domains are limited to `paper-api.alpaca.markets` and `api.alpaca.markets`
  (`nsh.json`), and all other requests are made to BYOK addresses configured by the user.
- Notifications, clipboard, file picker, sharing, and notification permissions are used only when the user
  triggers the corresponding feature.
- Privacy policy text: [privacy-policy.md](privacy-policy.md). Store copy and data safety
  form: [store-materials.md](store-materials.md).

## 5. Log and Crash Information Review

- `grep -rn "println!|eprintln!|console\." app/ext/wealth-native/src app/src`:
  - In production code, only `relay_server.rs` outputs `relay connection: <error>` when a connection fails
    (it contains no request content or packet bytes);
  - The three `console.warn` calls in `state.ts` output only the error reason, not commands or amounts;
  - All other `println!` calls are in tests or release benchmarks.
- The relay stores only ciphertext: `cargo test relay_state_on_disk` asserts that the on-disk state contains
  `sealed` and not the plaintext amount `998877`; the existing
  `shared_relay_verifies_capabilities_and_stores_only_ciphertext` asserts that retrieved packets contain no
  amounts.
- The app does not integrate a third-party crash-reporting SDK; platform crash logs contain only the stack
  trace, device model, and OS version, and the app does not proactively attach book contents.
- Conclusion: relay state, relay logs, app logs, and crash-reporting paths contain no plaintext amounts.

## 6. Publisher-Provided Prerequisites

These are preconditions for official store submission and do not affect installation and opening of this
RC:

- Google Play account, Android upload key, and Play App Signing.
- Apple Developer Team, distribution certificate, App Store Connect app record.
- Public HTTPS addresses for the privacy policy and support pages.
- If the official relay is enabled: production address, certificates, and TLS termination. Sync payloads
  are already end-to-end encrypted, but the official relay's external service must have TLS provided by a
  front proxy; otherwise, state this truthfully in the store form, or switch to supporting self-hosted
  relays only.
- The release owner reviews prices, age ratings, and contact information in the store copy.

## 7. Sign-Off

- Verification performed by: Claude Code (full regression, migration drill, four-platform build/smoke, log
  audit), 2026-12-14.
- Release owner: `<name / date>` (sign after manually reviewing this checklist, the release notes, and the
  store console fields).
- v1 sign-off status: internal RC verification complete; release owner sign-off and store submission not
  yet complete.
