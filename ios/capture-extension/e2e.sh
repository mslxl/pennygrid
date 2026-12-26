#!/usr/bin/env bash
# iOS end-to-end: build the App Intents extension, package the simulator app,
# run the OCR harness on a generated payment page, deliver its pennygrid:// link to
# the running app, then OCR the simulator screenshot and assert the record form
# opened filled in. Saving it is covered by `nsh test` and the Android emulator
# test, where a tap can be scripted.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$root/../.." && pwd)"
# The nix dev shell points DEVELOPER_DIR at a macOS-only SDK; use Xcode when
# it is installed so the iOS simulator SDK is visible.
if [[ -d /Applications/Xcode.app/Contents/Developer ]]; then
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
else
  export DEVELOPER_DIR="${DEVELOPER_DIR:-$(xcode-select -p)}"
fi
# In a non-login nix shell the dev shell's xcbuild `xcrun` comes first, and
# cc-rs then links the simulator runner without UIKit. Prefer Apple's shim.
export PATH="/usr/bin:$PATH"
if ! xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1; then
  echo "Xcode with an iOS simulator SDK is required (DEVELOPER_DIR=$DEVELOPER_DIR)" >&2
  exit 1
fi

echo "Building the App Intents extension and OCR harness…"
bash "$root/build.sh" >/dev/null
selftest="$root/build/capture-selftest"

echo "Packaging the simulator app…"
(cd "$repo" && nsh package --target ios-simulator -o "$root/build/app" >/dev/null)
app="$root/build/app/Pennygrid.app"
[[ -d "$app/PlugIns/CaptureIntents.appex" ]] || {
  echo "packaged app is missing PlugIns/CaptureIntents.appex" >&2
  exit 1
}

url="$("$selftest" 2>/dev/null | tail -1)"
[[ "$url" == pennygrid://capture?payload=* ]] || {
  echo "OCR harness did not produce a capture link" >&2
  exit 1
}

udid="$(xcrun simctl list devices booted -j | python3 -I -c '
import json, sys
data = json.load(sys.stdin)["devices"]
for runtime in data.values():
    for device in runtime:
        if device.get("state") == "Booted":
            print(device["udid"]); raise SystemExit
')"
if [[ -z "$udid" ]]; then
  udid="$(xcrun simctl list devices available -j | python3 -I -c '
import json, sys
data = json.load(sys.stdin)["devices"]
for runtime in data.values():
    for device in runtime:
        if "iPhone" in device.get("name", ""):
            print(device["udid"]); raise SystemExit
')"
  [[ -n "$udid" ]] || { echo "no iPhone simulator is available" >&2; exit 1; }
  xcrun simctl boot "$udid"
fi
xcrun simctl bootstatus "$udid" -b >/dev/null

echo "Installing and opening Pennygrid…"
xcrun simctl uninstall "$udid" com.mslxl.pennygrid >/dev/null 2>&1 || true
xcrun simctl install "$udid" "$app"
# iOS asks "Open in Pennygrid?" the first time a custom scheme arrives from
# another process. There is no touch API for a headless simulator, so record
# the approval LaunchServices would write after tapping Open. The sender name
# is the one `simctl openurl` uses.
xcrun simctl spawn "$udid" defaults write \
  com.apple.launchservices.schemeapproval \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->pennygrid" \
  -string com.mslxl.pennygrid
# Nor can the first-launch guide be tapped through: store that it is done, and
# the language the checks below read.
data="$(xcrun simctl get_app_container "$udid" com.mslxl.pennygrid data)"
mkdir -p "$data/Library/Application Support/nsh/com.mslxl.pennygrid"
echo '{"wealth.onboarding":"done","wealth.locale":"zh"}' \
  > "$data/Library/Application Support/nsh/com.mslxl.pennygrid/storage.json"
xcrun simctl launch "$udid" com.mslxl.pennygrid >/dev/null
sleep 3

echo "Delivering the OCR result through pennygrid://…"
xcrun simctl openurl "$udid" "$url"
sleep 3
shot="$root/build/e2e-screenshot.png"
xcrun simctl io "$udid" screenshot "$shot" >/dev/null

echo "Reading the simulator screenshot…"
"$selftest" ocr "$shot" > "$root/build/e2e-ocr.txt" 2>/dev/null || true
# Vision sometimes misreads the second glyph of 餐厅 at this screenshot scale;
# the merchant prefix is what proves the OCR text reached the form.
for expected in '保存支出' '12.34' '好味道'; do
  if ! grep -q "$expected" "$root/build/e2e-ocr.txt"; then
    echo "the record form does not show '$expected'; OCR saw:" >&2
    cat "$root/build/e2e-ocr.txt" >&2
    exit 1
  fi
done

echo "iOS capture e2e passed."
