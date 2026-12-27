# iOS Screenshot Capture and the User's Own AI

The iOS channel for "screenshot → the user's own AI → post after confirmation". The screenshot's text is
read on the device, or, for a model that sees, the screenshot itself is handed to the app. The app sends it
to the endpoint the user entered in Settings → Automatic capture. A result opens the record form filled in,
and is written to the book only when the user saves that form; until then it waits on the Review page.

## Composition

| Part | Location | Purpose |
| --- | --- | --- |
| App Intents extension | `ios/capture-extension/` | `拾格截图记账` receives a screenshot, runs Vision OCR or leaves the picture in the App Group, then opens a `pennygrid://` link. It has no network access and no settings of its own |
| Shared pictures | `SharedPictures` in `CaptureCore.swift`, `ext/wealth-native/src/app_group.rs` | The app creates `capture-pictures` in the App Group while the AI reads pictures; the extension leaves them in `captures/` under a UUID |
| Endpoint, model, key and requests | `src/transactions/captureAi.ts` | One OpenAI-compatible endpoint for all platforms, off by default |
| Pending records | `src/transactions/capture.tsx`, on the Review page | Enqueues, asks the AI, opens the record form; saving and ignoring both happen on the device |
| Deterministic rules and AI gate | `ext/wealth-native/src/capture.rs` | Builds the prompt and schema, checks the answer; `ios.shortcut` always needs the AI, and local confidence is pushed down |
| Packaging | `ios.extensions` in `nsh.json` | Places the prebuilt `.appex` into `PlugIns/`, with the App Group entitlement |

## Data flow

```
Shortcuts "Take Screenshot" / Control Center / Siri
  → CaptureScreenshotIntent (App Intents extension)
  → text:    Vision VNRecognizeTextRequest (on device)
             → pennygrid://capture?payload=<base64url(snapshot JSON)>
    picture: App Group captures/<UUID>
             → pennygrid://capture?image=<UUID>&at=<time>   (the app reads and deletes the file)
  → waits until the ledger is open and unlocked
  → Wealth.captureParse (Rust)
  → AI set up: POST <endpoint>/chat/completions → Wealth.captureApplyCloud (checked in Rust)
  → Storage pending-confirmation queue (on device)
  → record form filled in → user saves → signed post_expense / post_income → Loro book
```

## Setup

1. In Pennygrid, Settings → Automatic capture → **用自己的 AI 识别**: enter the endpoint, the model and, if the
   service needs one, the key. `https://host/v1` is completed to `/chat/completions`; the page shows the address
   requests go to.
2. Turn on **直接发送图片** if the model sees pictures. Without it, screenshots are read by OCR on the device
   and only their text is sent.
3. Create a shortcut: **Take Screenshot** → **拾格截图记账**, passing the screenshot to the "Screenshot"
   parameter. It can be added to Control Center, or run from Shortcuts, Siri or the share sheet.

With pictures on, the Review page also has **识别截图**, which picks up to 10 screenshots on any platform.

## The request

An OpenAI-compatible chat completion with `model` and `messages` only: some models refuse `temperature` or
`response_format`. The system message asks for one JSON object; the user message carries the time, the
schema, and the page's text or an `image_url` with the original picture as a `data:` URL (PNG, JPEG, GIF or
WebP up to 20 MB; the extension converts other formats to PNG). The schema:

`kind` (`expense` / `income`, empty when the page is not one completed payment), `amount`, `currency`,
`merchant`, `occurred_on`, `category`, `description`, `confidence`.

`<think>` blocks, code fences and sentences around the object are dropped. Rust accepts only `expense` /
`income`, a positive amount, a valid currency and day, and a non-empty description.

## Parsing and gates

- OCR text comes with `package = ios.shortcut` and always needs the AI, with local confidence capped at 60. Pictures come
  as `ios.shortcut` or, picked in the app, `app.image`, with a hash of the picture instead of texts.
- New captures are sent automatically. Those that waited from before the AI was set up are sent only when the
  user presses **用 AI 识别**.
- A failed request (timeout after 120 seconds, HTTP error, an answer without usable JSON) shows its reason on the row, with
  a retry. A local candidate from OCR can still be checked and saved.
- An AI result is always below confidence 80, and the record form opens for the user to check it.
- The queue is deduplicated by fingerprint, for a picture its hash; within 24 hours after confirmation the same page is not
  added again.

## Privacy boundary

- With the AI off, nothing leaves the device.
- The app sends the page's text, or with pictures on the original screenshot, only to the endpoint the user entered
  (`http` is allowed for models on the local network; `https` is recommended). No other book data is sent.
- The endpoint and model live in `Storage` (`wealth.capture.ai`). The key is apart (`wealth.capture.ai.key`) and always
  sealed; see [security-lock-encryption.md](security-lock-encryption.md#keys-to-other-services).
- Requests are not cached: the system's HTTP cache would keep the screenshot and the key on disk.
- A screenshot waits in the app's `captures/` folder, sealed like the ledger with local encryption, until it is read, ignored or
  the profile is destroyed. In the App Group it lies unsealed until the app opens and takes it.
- The pending-confirmation queue lives in `Storage` (on device) and does not enter the shared book.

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
- Metadata is written to `CaptureIntents.appex/Metadata.appintents/`, which is how Shortcuts discovers the intents;
- `nsh` copies the whole `.appex` into `Pennygrid.app/PlugIns/` and performs an ad-hoc signature for the simulator.

## Verification

- Rust: `cargo test capture` covers the source, template, confidence and AI results, for text and pictures;
  `cargo test app_group` covers handing over pictures.
- Headless app test: `nsh test --filter "own AI"` (setup, failure, retry, nothing sent without it) and
  `--filter "model that sees"` (the picture is sent, no text). The network is a stub.
- OCR/link harness: `build/capture-selftest` draws a payment page on macOS, runs Vision OCR with the same
  `CaptureCore.swift`, leaves a picture as the extension does, and prints the `pennygrid://` link; the `ocr <png>` mode is also used to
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
- Handing over a picture through the App Group needs the extension signed with the group; without it the extension falls back to OCR.
- AI results are candidates, not automatic postings; the user still checks and edits them in the record form.
- iOS allows plain `http` only to local addresses.
