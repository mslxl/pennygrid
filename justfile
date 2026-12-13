# Run and build the wealth app. Every recipe uses the flake's toolchain, so
# `just desktop` works from a fresh checkout without `nix develop` first.

set shell := ["bash", "-euo", "pipefail", "-c"]

app := "app"

default:
    @just --list

# A native window on this machine (AppKit on macOS, GTK on Linux, Win32 on Windows).
desktop *args:
    nix develop -c nsh run {{app}} {{args}}

# The app in a browser, with hot updates: opens the address nsh prints.
# Pass `--port 8791` when a native run already holds the default 8790.
web *args:
    nix develop -c nsh run {{app}} --target web {{args}}

# A static site in app/.nsh/out/Wealth.
web-build:
    nix develop -c nsh package {{app}} --target web

# Run on a phone simulator: `just mobile ios` or `just mobile android`.
mobile target="ios":
    just {{target}}

# Boot an iPhone simulator and run the app on it.
ios: ios-simulator
    nix develop -c nsh run {{app}} --target ios

ios-simulator:
    nix run .#ios-simulator

# Build the accessibility-service bridge AAR merged into the Android package.
capture-aar:
    nix develop -c bash app/android/capture/build.sh

# Build the App Intents extension (Vision OCR + BYOK) merged into the iOS app.
ios-intents:
    DEVELOPER_DIR="$(xcode-select -p)" bash app/ios/capture-extension/build.sh

# Build the iOS simulator app with its App Intents extension.
ios-package: ios-intents
    nix develop -c bash -lc 'export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer; cd {{app}} && nsh package --target ios-simulator'

# iOS screenshot OCR end-to-end on a simulator.
ios-capture-e2e:
    DEVELOPER_DIR="$(xcode-select -p)" nix develop -c bash app/ios/capture-extension/e2e.sh

# Build the Android APK (includes the capture AAR) into app/.nsh/out/Wealth.apk.
android-package: capture-aar
    nix develop -c bash -lc 'cd {{app}} && nsh package --target android'

# Read-screen end-to-end test on a running emulator or device.
android-capture-e2e: android-emulator-ready
    nix develop -c bash app/android/capture/e2e.sh

# Start an Android emulator if none runs, then run the app on it.
android: capture-aar android-emulator-ready
    nix develop -c nsh run {{app}} --target android

# Start the Android emulator (first run creates the `wealth` AVD).
android-emulator:
    nix run .#android-emulator

# Waits for a running emulator, starting one in the background if needed.
android-emulator-ready:
    #!/usr/bin/env bash
    set -euo pipefail
    adb() { nix develop -c adb "$@"; }
    if adb devices | awk 'NR > 1 && $2 == "device" { found = 1 } END { exit !found }'; then
        exit 0
    fi
    echo "Starting the Android emulator in the background…"
    log="${TMPDIR:-/tmp}/wealth-android-emulator.log"
    nohup nix run .#android-emulator > "$log" 2>&1 &
    adb wait-for-device
    for _ in $(seq 1 90); do
        if [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then
            echo "Android emulator is up"
            exit 0
        fi
        sleep 2
    done
    echo "The Android emulator did not finish booting; see $log" >&2
    exit 1

# Headless tests on the real Loro document.
test:
    nix develop -c bash -lc 'cd app && nsh test'

# cargo check + TypeScript.
check:
    nix develop -c bash -lc 'cd app && nsh check'

# Remove build output (keeps sources and lock files).
clean:
    rm -rf app/target app/.nsh app/ext/wealth-native/target
