# wealth

A local-first portfolio tracker: the UI is [Native Shell](https://nsh.dev) (TSX), and
every account, holding, transaction and version of the portfolio lives in a
[Loro](https://loro.dev) CRDT document written in Rust.

## What it does

- **Overview**: net worth, gain, holdings and the largest account, computed from the document.
- **Accounts**: every account with its holdings; add an account or a holding, update a price.
- **Activity**: record buys, sells, dividends and deposits.
- **History**: every change to the Loro document, newest first; preview an earlier
  version, restore it (as a new change — the past is never rewritten).

The portfolio is kept in the app's own storage on every platform (a file on the
desktop and the phones, `localStorage` on the web), and a second window or tab
merges with it. Versions, transactions and balances all come from Loro, so two
copies of the document can merge instead of overwriting each other.

## Layout

```text
flake.nix                 the toolchain: nsh 0.7.2, Rust, wasm-bindgen 0.2.129
nix/nsh.nix               the nsh package (desktop, web, iOS and Android runtimes)
nix/android.nix           the Android SDK, emulator and system image
nix/ios.nix               the iOS simulator launcher
justfile                  just desktop | web | ios | android
app/
  App.tsx                 the shell: sidebar on wide screens, tab bar on phones
  App.test.tsx            headless tests (`nsh test`), on the real Loro document
  nsh.json                app id, theme, the ext/ crate
  theme.json              shadcn-style tokens, light and dark
  src/
    state.ts              opens the document, saves it, shows a preview
    overview.tsx          net worth and accounts
    accounts.tsx          holdings and the forms
    activity.tsx          transactions
    history.tsx           Loro versions, preview and restore
    ui.tsx                cards, buttons, colors
  ext/wealth-native/      the Rust module TSX imports as `wealth-native`
    src/lib.rs            the `Wealth` module: operations, snapshot types
    src/portfolio.rs      the Loro document: containers, history, merge
```

`app/ext/wealth-native` is an nshm: `#[native_module("wealth-native")]` registers
the `Wealth` module, and its TypeScript declarations are generated from the Rust
types into `app/.nsh/types/wealth-native.d.ts`, so `nsh check` type-checks TSX
against the Rust signatures.

## Run it

From the repository root:

```sh
just desktop      # a native window on this machine
just web          # in a browser, with hot updates
just ios          # boots an iPhone simulator, then runs on it
just android      # starts the Android emulator if needed, then runs on it
just mobile ios   # the same two, by name: ios or android
```

`just` calls `nix develop`/`nix run` itself, so no shell setup is needed. The
same commands inside the dev shell:

```sh
nix develop
nsh run app                 # this machine's window (AppKit on macOS)
nsh run app --target web    # open the printed address in a browser
nsh run app --target ios    # the booted simulator, or the newest iPhone
nsh run app --target android
nsh test                    # headless: opens the app, presses, types, checks
nsh check                   # cargo check + TypeScript
nsh package app --target web  # a static site in app/.nsh/out/Wealth
```

The dev shell provides `nsh`, Rust with the `wasm32-unknown-unknown`,
`aarch64-apple-ios*` and `*-linux-android` targets, the matching `wasm-bindgen`
CLI, clang/llvm-ar for wasm builds, the Android SDK with an emulator and system
image, JDK 21, and `just`. iOS builds use Xcode's toolchain and the simulator
runtime Apple ships; the flake checks for Xcode and `nix run .#ios-simulator`
boots it. Android's emulator is `nix run .#android-emulator`, which creates the
`wealth` AVD on first use.

Outside Nix the same tools work: install `nsh` from nsh.dev, Rust from rustup,
`wasm-bindgen-cli` 0.2.129 (the version NSH 0.7.2's web runtime links), the
Android SDK/NDK, and Xcode for iOS.

## Loro in the app

`portfolio.rs` keeps one `LoroDoc` and applies each UI operation to the same
containers (`accounts` map → per-account `holdings` map, `transactions` list),
so concurrent edits merge. Changes carry a message (`Add account Travel fund`,
`Record a buy`) and a timestamp from NSH's clock, which is read from the page on
the web; the history screen lists them newest first.

Persistence is in TSX (`src/state.ts`): after each change the app stores Loro's
own snapshot (`Wealth.exportUpdate()`) in `Storage`, merges anything another
window wrote, and loads it at launch. Keeping `Storage` out of the Rust module
means the module runs the same on every host, and a test engine starts from the
storage the test gives it.

## Notes

- `app/nsh.json` uses the id `com.mslxl.wealth`; apps with one id share their
  data, so keep it stable across releases.
- The document is sent to the UI as a snapshot after each change; the Rust side
  owns the document, and TSX never holds a writable copy.
