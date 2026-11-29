# wealth

A local-first portfolio tracker built with [Native Shell](https://nsh.dev) and
[Loro](https://loro.dev): the UI is TSX on NSH's native engine, and the portfolio
is a Loro CRDT document in Rust.

The app lives in [`app/`](app/README.md); the toolchain, iOS simulator launcher
and Android SDK/emulator come from `flake.nix`.

```sh
just desktop    # a native window on this machine
just web        # in a browser, with hot updates
just ios        # boots an iPhone simulator, then runs on it
just android    # starts the Android emulator if needed, then runs on it
just test       # headless tests on the real document
```

`just` uses `nix develop`/`nix run` itself. Or enter the shell first:

```sh
nix develop
nsh run app --target web
```

See [`app/README.md`](app/README.md) for the screens, the Loro document and how
data is kept.
