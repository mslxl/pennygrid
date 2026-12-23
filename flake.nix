{
  description = "wealth — a local-first portfolio tracker built with Native Shell (nsh.dev) and Loro (loro.dev)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      rust-overlay,
    }:
    let
      # nixpkgs unstable (26.11) dropped x86_64-darwin; pin 26.05 to build
      # there. The Android SDK pulls in enough of nixpkgs that the dropped
      # platform fails evaluation, so it is not listed.
      systems = [
        "aarch64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system);
      pkgsFor =
        system:
        import nixpkgs {
          inherit system;
          overlays = [ rust-overlay.overlays.default ];
          # androidenv's SDK and emulator are unfree; the SDK's licence is
          # accepted here (Android's SDK licence, not the app's).
          config = {
            allowUnfree = true;
            android_sdk.accept_license = true;
          };
        };

      # The runtimes the dev shell and the app need. iOS is published for
      # Apple silicon Macs only.
      nshComponents =
        system:
        [ "web" "android" ] ++ nixpkgs.lib.optional (system == "aarch64-darwin") "ios";

      rustTargets =
        system:
        [ "wasm32-unknown-unknown" ]
        ++ nixpkgs.lib.optionals (nixpkgs.lib.hasSuffix "darwin" system) [
          "aarch64-apple-ios"
          "aarch64-apple-ios-sim"
          "aarch64-apple-ios-macabi"
        ]
        ++ [
          "aarch64-linux-android"
          "armv7-linux-androideabi"
          "x86_64-linux-android"
        ];

      # The toolchain both the dev shell and the `nix run` apps use.
      toolchainFor =
        system:
        let
          pkgs = pkgsFor system;
          clang = pkgs.llvmPackages.clang-unwrapped;
          llvm = pkgs.llvmPackages.llvm;
        in
        {
          inherit pkgs clang llvm;
          rust = pkgs.rust-bin.stable.latest.default.override {
            targets = rustTargets system;
          };
          nsh = pkgs.callPackage ./nix/nsh.nix { components = nshComponents system; };
          android = pkgs.callPackage ./nix/android.nix { };
          wasmBindgen = pkgs.wasm-bindgen-cli_0_2_129;
        };
    in
    {
      packages = forAllSystems (
        system:
        let
          tools = toolchainFor system;
        in
        {
          nsh = tools.nsh;
          android-sdk = tools.android.sdk.androidsdk;
          default = tools.nsh;
        }
      );

      devShells = forAllSystems (
        system:
        let
          tools = toolchainFor system;
          pkgs = tools.pkgs;
        in
        {
          default = pkgs.mkShell {
            packages = [
              tools.nsh
              tools.rust
              tools.wasmBindgen
              pkgs.pkg-config
              pkgs.openssl
              pkgs.go-task
              pkgs.jdk21
              tools.android.sdk.androidsdk
            ];

            # wasm builds marshal C through clang/llvm-ar for wasm32.
            CC_wasm32_unknown_unknown = "${tools.clang}/bin/clang";
            AR_wasm32_unknown_unknown = "${tools.llvm}/bin/llvm-ar";

            ANDROID_HOME = "${tools.android.sdk.androidsdk}/libexec/android-sdk";
            ANDROID_SDK_ROOT = "${tools.android.sdk.androidsdk}/libexec/android-sdk";
            ANDROID_NDK_HOME = "${tools.android.sdk.androidsdk}/libexec/android-sdk/ndk/30.0.16248370";
            JAVA_HOME = "${pkgs.jdk21}";

            shellHook = ''
              # Rust's cc crate finds a wasm-capable clang through the target
              # variables. Do not put the Nix clang first on PATH: it has no
              # macOS sysroot, and native builds must keep Apple's clang.
              # A Nix-provided Apple SDK sets DEVELOPER_DIR/SDKROOT; iOS builds
              # need Xcode's own SDKs (xcrun --sdk iphonesimulator), so point
              # them back at the installed Xcode. `xcode-select -p` echoes
              # DEVELOPER_DIR, so clear it first or it reports Nix's SDK.
              unset DEVELOPER_DIR SDKROOT
              xcode_dir=$(xcode-select -p 2>/dev/null || true)
              if [ -z "$xcode_dir" ] || [ ! -d "$xcode_dir/Platforms/iPhoneSimulator.platform" ]; then
                if [ -d /Applications/Xcode.app/Contents/Developer/Platforms/iPhoneSimulator.platform ]; then
                  xcode_dir=/Applications/Xcode.app/Contents/Developer
                fi
              fi
              if [ -n "$xcode_dir" ] && [ -d "$xcode_dir/Platforms/iPhoneSimulator.platform" ]; then
                export DEVELOPER_DIR="$xcode_dir"
              fi
              # Rust's toolchain propagates Nix's cc-wrapper onto PATH, and it
              # injects -mmacos-version-min, which clang rejects alongside
              # -mios-simulator-version-min. Point both cc-rs and rustc's
              # linker for the iOS targets at Apple's clang instead.
              for ios_target in aarch64_apple_ios_sim aarch64_apple_ios; do
                export "CC_$ios_target=/usr/bin/clang"
                export "CXX_$ios_target=/usr/bin/clang++"
                export "AR_$ios_target=/usr/bin/ar"
              done
              export CARGO_TARGET_AARCH64_APPLE_IOS_SIM_LINKER=/usr/bin/clang
              export CARGO_TARGET_AARCH64_APPLE_IOS_LINKER=/usr/bin/clang
              # The emulator and avdmanager keep writable state under $HOME.
              export ANDROID_USER_HOME="''${ANDROID_USER_HOME:-$HOME/.android}"
              export ANDROID_AVD_HOME="''${ANDROID_AVD_HOME:-$ANDROID_USER_HOME/avd}"
              export ANDROID_EMULATOR_HOME="''${ANDROID_EMULATOR_HOME:-$ANDROID_USER_HOME}"
              mkdir -p "$ANDROID_AVD_HOME"

              echo "wealth dev shell — nsh $(nsh --version | cut -d' ' -f2), rustc $(rustc --version | cut -d' ' -f3 | tr -d '(')"
              echo "  task dev-desktop | task dev-web | task dev-ios | task dev-android"
              if [ -z "''${DEVELOPER_DIR:-}" ]; then
                echo "  note: Xcode is not installed; the iOS simulator target needs it" >&2
              fi
            '';
          };
        }
      );

      # `nix run .#web` builds the static site in app/.nsh/out/Pennygrid, with the
      # same toolchain as the dev shell.
      apps = forAllSystems (
        system:
        let
          tools = toolchainFor system;
          pkgs = tools.pkgs;

          web = pkgs.writeShellApplication {
            name = "wealth-web";
            runtimeInputs = [
              tools.nsh
              tools.rust
              tools.wasmBindgen
              tools.clang
              tools.llvm
              pkgs.pkg-config
              pkgs.openssl
            ];
            text = ''
              export CC_wasm32_unknown_unknown="${tools.clang}/bin/clang"
              export AR_wasm32_unknown_unknown="${tools.llvm}/bin/llvm-ar"
              cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)/app" 2>/dev/null || cd app
              nsh package --target web "$@"
            '';
          };
        in
        {
          web = {
            type = "app";
            program = "${web}/bin/wealth-web";
          };
          android-emulator = {
            type = "app";
            program = "${tools.android.emulator}/bin/wealth-android-emulator";
          };
          default = self.apps.${system}.web;
        }
        // nixpkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
          ios-simulator = {
            type = "app";
            program = "${pkgs.callPackage ./nix/ios.nix { }}/bin/wealth-ios-simulator";
          };
        }
      );

      formatter = forAllSystems (system: (pkgsFor system).nixfmt-rfc-style);
    };
}
