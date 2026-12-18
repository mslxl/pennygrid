# wealth

A local-first personal finance app built with [Native Shell](https://nsh.dev)
and [Loro](https://loro.dev): the UI is TSX on NSH's native engine, and the
ledger is a set of signed Loro documents in Rust. Everyday spending, investment
holdings and net worth live in one double-entry book; devices sync directly or
through an optional relay, with end-to-end encryption.

The app lives in [`app/`](app/README.md); the toolchain, iOS simulator launcher
and Android SDK/emulator come from `flake.nix`.

```sh
task dev-desktop    # a native window on this machine
task dev-web        # in a browser, with hot updates
task dev-ios        # boots an iPhone simulator, then runs on it
task dev-android    # starts the Android emulator if needed, then runs on it
task test           # headless tests on the real documents
```

The tasks run in the flake dev shell, which direnv loads from `.envrc`. Or enter the shell first:

```sh
nix develop
nsh run app --target web
```

See [`app/README.md`](app/README.md) for the screens, documents and how data is
kept. Release information:

- [Wealth 1.0.0 release notes](docs/release-notes-1.0.0.md)
- [Release checklist](docs/release-checklist.md)
- [Migration drill](docs/v1-migration-drill.md)
- [Privacy policy](docs/privacy-policy.md)
