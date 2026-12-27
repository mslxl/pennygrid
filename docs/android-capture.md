# Android Accessibility Capture Auto-Recording

An Android entry channel built on "accessibility capture + local deterministic rules + user confirmation". It is not silent, fully automatic:
a page opens Pennygrid's record form filled in, and is written to the book only when the user saves that form. Closed without saving, it waits as a pending-confirmation record.

## Composition

| Part | Location | Purpose |
| --- | --- | --- |
| Accessibility service | `android/capture/` (built into `android/capture.aar`) | Reads only the success-page text of whitelisted payment apps, and hands it to Pennygrid via a `pennygrid://` link targeting this app's own package name |
| Local rules | `ext/wealth-native/src/capture.rs` | Deterministically parses page text into amount, currency, merchant, date, category hint, and confidence |
| Pending records | `src/transactions/capture.tsx`, on the Review page | Lists candidate records, each opening the record form or ignored; stored in local `Storage`, never in Loro |
| The user's own AI | `src/transactions/captureAi.ts`; set up under Settings → Automatic capture | Off by default; once on, the app sends the text of unknown/low-confidence pages to the endpoint the user entered (see [ios-capture.md](ios-capture.md#the-request)) |

## Data flow

```
Payment app success page
  → CaptureService (AccessibilityService, this app's package name, no impersonation)
  → explicit VIEW intent: pennygrid://capture?payload=<base64url(JSON)> (text only, never written to disk)
  → UrlScheme.on("open") → Wealth.captureParse (Rust deterministic rules)
  → Storage pending-confirmation queue (on device)
  → record form filled in (`src/transactions/record.tsx`) → user saves → signed post_expense / post_income commands → Loro book
```

The service uses `setPackage("com.mslxl.pennygrid")` to send the link only to itself, so other apps that
registered the `wealth` scheme cannot receive it. The link is also used for desktop debugging and automated tests; the URL is untrusted input, the Rust side enforces a 256 KiB
limit and validates field by field, and the service truncates overlong pages at 64 KiB to avoid exceeding binder transaction limits.

## Whitelist and "no package-name impersonation"

The service reads the following apps by **exact package name** only, and the service itself declares `com.mslxl.pennygrid`:

- Alipay `com.eg.android.AlipayGphone`
- WeChat `com.tencent.mm`
- UnionPay `com.unionpay`
- ICBC `com.icbc`, CCB `com.chinamworld.main`, Bank of China `com.chinamworld.bocmbci`
- ABC `com.android.bankabc`, Bank of Communications `com.bankcomm.Bankcomm`, China Merchants Bank `cmb.pb`, Postal Savings Bank `com.yitong.mbank.psbc`

It does not copy another bookkeeping app's `com.google.android.accessibility.selecttospeak` package-name impersonation,
nor does it declare the service as a system or third-party vendor component. An app that copies a package name
is treated as a local unknown source, and the rules do not borrow the identity of a real payment app.

## Rules and confidence

`capture.rs` performs deterministic string matching only and does not call a model:

- Success prompts: `支付成功`, `付款成功`, `交易成功`, `收款成功`, etc.; the association of refund pages is not
  guessed and is left for manual handling.
- Amount: `¥` / `￥` / `CNY` / `RMB` / `HK$` / `$` or the `元` suffix; integer minor units, floating point
  forbidden; discount lines (`-2.00元`) are not treated as the amount actually paid.
- Merchant: labels such as `收款方`, `商户全称`, `付款给`, `收款人`; leave blank if absent, never guess.
- Date: the first 10 characters of the snapshot time; when missing, the record form defaults to today and shows a hint.
- Category hints: food & dining/transport/shopping/utilities/entertainment/healthcare/education/housing/communications keywords.
- Fingerprint: order number preferred, otherwise FNV-1a of `package name + amount + merchant + date + minute`; repeated reads of the same page are
  kept as a single entry, and after confirmation the same fingerprint is not added again within 24 hours.

When local confidence is below 80, there is no amount, or the source package name is unknown, the record is marked `needs_cloud`. AI results may only be used for
these pages, and their confidence is capped below 80; asking the AI about a page already recognized locally is rejected by Rust.

## Privacy boundaries

- The service reads text nodes only and skips password fields; it does not take screenshots, run OCR, tap, type, or scroll.
- The service does not access the network or write files; snapshots are delivered only through an explicit intent targeting this app's own package name.
- Only success pages of whitelisted apps are read; unknown apps are not read at all, avoiding treating chat/bank lists as payment pages.
- The pending-confirmation queue lives in `Storage` (on device) and does not enter the shared book; entries are removed from the queue after being ignored or confirmed.
- The user's own AI is off by default. Once the user turns it on and enters an endpoint, the app (not the service) sends it the
  text of pages the local rules could not read. "Send screenshots as images" does not change this: the service has no picture to
  send. It only adds picking screenshots on the Review page.

## Build

```sh
task build-capture-aar              # bash android/capture/build.sh
task build-android                  # nsh package --target android
```

`capture.aar` is built by `android/capture/build.sh` using the SDK's `android.jar` + `javac --release 11`,
and `android.libraries` in `nsh.json` merges it into the APK. Sources and resources live in
`android/capture/`; the AAR is a reproducible build artifact; re-run `task build-capture-aar` after changing the service.

## Verification

- Rust: `cargo test capture:: --lib` (covering the Alipay template, unknown source, refund,
  AI gate, and invalid input).
- Headless end-to-end: `nsh test --filter "read payment"`, `--filter "repeats"`,
  `--filter "own AI"`. Covers "not written before confirmation, written after confirmation, no duplication on repeats, nothing sent without an AI set up".
- Android device/emulator: `task test-android-capture` (or
  `bash android/capture/e2e.sh`). The script reinstalls Pennygrid (clearing app data on the
  emulator), builds and installs a **test page belonging to this app itself** (package name
  `com.mslxl.pennygrid.capturetest`, not any real payment app), enables the accessibility service, and verifies that the record form
  opens filled in, the ledger list is unchanged when it is closed, and the entry appears with its marks once saved. Test page sources are in `android/capture/fixture/`,
  and build artifacts go to a temporary directory, not distributed with the release package. On Android 13+, if "Restricted settings" prevents enabling the
  accessibility service of a sideloaded app, you must first allow the app manually in system settings.

## Known limitations

- On Android, `schemes` generates this app's own VIEW/BROWSABLE filter (confirmed in the
  nsh 0.7.2 packaging output). Links are received both on cold start and while running; the service points the intent only at this app's own package name and
  does not hand it to the system chooser. Overlong pages are truncated at 64 KiB, keeping only the amount and merchant lines at the top of the page.
- Templates depend on payment app page structure; after a redesign the rules lower their confidence and fall back to the AI or manual handling, rather than silently recording wrong data.
- On Android 13+, the accessibility toggle for sideloaded apps is subject to "Restricted settings" and requires the user to allow it manually in system settings;
  OEM background keep-alive has no standard app API, so the service may be reclaimed by the system; it resumes reading only after being re-enabled.
- Only success pages are covered; in-progress, failed, and refund pages do not automatically generate book records.
- See [play-accessibility-compliance.md](play-accessibility-compliance.md) for Play compliance materials.
