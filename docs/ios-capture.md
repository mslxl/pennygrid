# iOS Screenshot OCR and BYOK Bookkeeping

The iOS channel for "screenshot → on-device Vision OCR → the user's own AI parsing → post after
confirmation." Both the screenshot and OCR happen on the device; only the OCR text is sent to the
endpoint the user configured. A parse result opens the record form filled in, and is written to the
book only when the user saves that form; until then it waits as a pending-confirmation record.

## Composition

| Part | Location | Purpose |
| --- | --- | --- |
| App Intents extension | `ios/capture-extension/` | `拾格截图记账` receives screenshots, runs Vision OCR, optionally parses with BYOK, then opens a `pennygrid://` link; `拾格配置 AI` stores the endpoint/model/Key in the Keychain |
| OCR, Keychain, and cloud calls | `CaptureCore.swift` | Runs in the same process as the extension: screenshot bytes never leave the device, and cloud requests are sent on the app's behalf by the App Intent |
| Pending-confirmation inbox | `src/transactions/capture.tsx`, under Settings → Automatic capture | Decodes `{kind, snapshot, cloud}`, enqueues after passing the Rust gate and opens the record form; saving and ignoring both happen on the device |
| Deterministic rules and cloud gate | `ext/wealth-native/src/capture.rs` | `ios.shortcut` is fixed to `iOS 截图` / `ios.ocr`, always requires BYOK, and local confidence is pushed down |
| Packaging | `ios.extensions` in `nsh.json` | Places the prebuilt `.appex` into `PlugIns/`; the simulator uses an ad-hoc signature |

## Data flow

```
Shortcuts "Take Screenshot" / Control Center / Siri
  → CaptureScreenshotIntent (App Intents extension)
  → Vision VNRecognizeTextRequest (on device)
  → optional: BYOKCloud.parse (the extension calls the user's OpenAI-compatible endpoint directly)
  → OpenURLIntent: pennygrid://capture?payload=<base64url(JSON)>
       { kind: "ios.ocr", snapshot: { package: "ios.shortcut", texts, ... }, cloud?: {...} }
  → UrlScheme.on("open") → receiveLink
  → Wealth.captureParse (Rust) → if needed Wealth.captureApplyCloud (revalidated in Rust)
  → Storage pending-confirmation queue (on device)
  → record form filled in → user saves → signed post_expense / post_income → Loro book
```

The link contains only the OCR text and (optionally) the JSON returned by the AI — no image. `cloud`
results are never posted directly: they first go through the same Rust validation as the Android cloud
fallback, apply only to the `ios.ocr` pending-confirmation record, and have their confidence pushed below
80; cloud results cannot be applied to non-screenshot pages that were recognized locally.

## Shortcut configuration

1. Run **拾格配置 AI** (`ConfigureBYOKIntent`) once in Shortcuts:
   - Enter the full `/chat/completions` URL for the endpoint, such as a self-hosted gateway or an OpenAI-compatible service;
   - The model name is saved together with the endpoint;
   - The Key is stored in the Keychain. Running it again with the Key left empty clears the configuration, after which only local candidates are kept and no network is used.
2. Create a new shortcut: **Take Screenshot** → **拾格截图记账**, passing the screenshot from
   the previous step to the "Screenshot" parameter.
3. You can add this shortcut to Control Center (Settings → Control Center → Shortcuts), or run it from
   Shortcuts, Siri, or the share sheet; after it runs, Pennygrid opens the record form filled in from the screenshot.

When AI is not configured, the extension makes no network requests, and the screenshot still becomes a
local candidate; in the inbox the user can use "Copy Cloud Recognition Request" to hand the same OCR text to their own AI manually and paste the JSON back.

## Parsing and gates

- The source is fixed to `package = ios.shortcut`, name `iOS 截图`, template `ios.ocr`; screenshot pages are always
  `needs_cloud`, with local confidence capped at 60.
- When the extension returns `cloud`, `captureApplyCloud` accepts only `expense`/`income`, a positive amount, and
  a non-empty description, and maps it to the `cloud.fallback` template; if any field is invalid, the local candidate is kept.
- A failed cloud call (timeout, HTTP error, model returning non-JSON) does not block the screenshot from being enqueued; the
  extension drops `cloud` and continues to open the link.
- The queue is deduplicated by fingerprint; within 24 hours after confirmation, the same page is not added again.
- Saving the record form is the only write path; ignoring only removes the queue item. It is the form of manual posting, so every option there applies.

## Privacy boundary

- Screenshot bytes are handed to Vision only within the extension process; they are not uploaded or written to disk, and the link contains no image.
- The extension sends the OCR text to the user's own configured `endpoint` (`http` is allowed for LAN models; `https` is recommended). It accesses no other network.
- The BYOK Key is stored in the Keychain: service `com.mslxl.pennygrid.ios.byok`, account `config`,
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`; the TSX app never reads the Key.
- Cloud requests are sent on the app's behalf by the App Intent extension; the app itself needs neither network permission nor the Key.
- The pending-confirmation queue lives in `Storage` (on device) and does not enter the shared book; before confirmation it does not appear in the activity list.

## Build

```sh
task build-ios-intents     # build the simulator/device .appex, Metadata.appintents, and the macOS test harness
task build-ios             # unsigned device IPA: nsh package --target ios, zipped as Payload/Pennygrid.app
task build-ios-simulator   # simulator app: nsh package --target ios-simulator (places the .appex into PlugIns)
task build-ios -- --serve  # after building, host the IPA and a SideStore source.json on the LAN (optional --port N)
task build-ios -- --watch  # rebuild the IPA when app sources change (combine with --serve to refresh the hosted files)
```

Requires Xcode's iOS SDK (iOS 18+). The nix dev shell points `DEVELOPER_DIR` at an apple-sdk that only has the macOS
SDK, so `build.sh`/`e2e.sh` prefer to switch to `/Applications/Xcode.app/Contents/Developer`.

The extension has no Xcode project; `build.sh` compiles directly with `swiftc` and generates metadata with
`appintentsmetadataprocessor`:

- `const-protocols.json` lists the App Intents protocols; compilation generates
  `<source>.swiftconstvalues` (valid only for the compile task, hence `-c` first and then linking);
- Metadata is written to `CaptureIntents.appex/Metadata.appintents/`, which is how Shortcuts discovers the two intents;
- `nsh` copies the whole `.appex` into `Pennygrid.app/PlugIns/` and performs an ad-hoc signature for the simulator.

## Verification

- Rust: `cargo test capture::` includes
  `capture_always_sends_ios_screenshots_through_byok` (source, template, forced BYOK,
  confidence, and cloud results mapping to `cloud.fallback`).
- Headless app test: `nsh test`'s
  `applies an iOS App Intent cloud answer only to the OCR screenshot` covers
  "the cloud answer applies only to this screenshot" and "nothing is written to the activity list before confirmation"; pending confirmation, confirmation, and deduplication are covered by the same test group.
- OCR/link harness: `build/capture-selftest` draws a payment page on macOS, runs Vision OCR with the same
  `CaptureCore.swift`, and prints the `pennygrid://` link; the `ocr <png>` mode is also used to
  read simulator screenshots.
- Simulator end to end: `task test-ios-capture`. The script builds the extension and app, packages the simulator app, installs it on
  a booted iPhone simulator, runs the harness to generate a link, delivers it with `simctl openurl`, then takes a screenshot and uses
  Vision OCR to assert that the record form opened with `12.34` and `好味道餐厅`.
  - A headless simulator has no touch API, and the first time iOS opens a custom scheme from another process it shows the
    "Open in “Pennygrid”?" prompt. The script pre-writes approval in LaunchServices:
    the `com.apple.launchservices.schemeapproval` entry
    `com.apple.CoreSimulator.CoreSimulatorBridge-->pennygrid = com.mslxl.pennygrid`.
  - For the same reason it stores the first-launch guide as done before the first launch.
  - Saving the form is covered by `nsh test` and the Android simulator tests; the iOS simulator is only verified up to
    the form opening filled in.

## Known limitations

- Requires iOS 18+ (`supportedContentTypes`, `OpenURLIntent`). On a real device, the Shortcuts app needs to
  index the extension the first time; the simulator e2e does not actually run a shortcut, it only delivers the same link the shortcut would open.
- The entry point is App Intents/Shortcuts (which can be placed in Control Center, Siri, and the share sheet); there is no separate
  Share Extension. When sharing a screenshot, you can go through the shortcut's "Take Screenshot" step.
- Vision is sensitive to screenshot quality and page layout; if no text is recognized, the extension errors out directly and does not create an empty record.
- BYOK results are candidates, not automatic postings; fields returned by the model are still checked and edited by the user in the record form.
- Users may enter an `http` endpoint (for LAN models), but remote services should use `https`; request content contains only
  OCR text, not images or book data.
