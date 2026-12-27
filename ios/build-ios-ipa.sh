#!/usr/bin/env bash
# Package the unsigned iOS device IPA (app + App Intents and widget extensions).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
developer_dir="$(xcode-select -p)"

DEVELOPER_DIR="$developer_dir" bash "$root/ios/capture-extension/build.sh"
DEVELOPER_DIR="$developer_dir" bash "$root/apple/widgets/build.sh" ios

cd "$root"
DEVELOPER_DIR="$developer_dir" nsh package --target ios -o .nsh/out/ios-device

# SideStore signs the app again and registers the app groups it finds in the
# entitlements, which only a signature can carry: an ad hoc one names them.
entitlements="$(mktemp -d "${TMPDIR:-/tmp}/wealth-entitlements.XXXXXX")"
trap 'rm -rf "$entitlements"' EXIT
plutil -extract ios.entitlements xml1 -o "$entitlements/groups.plist" nsh.json
app="$root/.nsh/out/ios-device/Pennygrid.app"
codesign --force --sign - --entitlements "$entitlements/groups.plist" "$app/PlugIns/WealthWidgets.appex"
codesign --force --sign - --entitlements "$entitlements/groups.plist" "$app/PlugIns/CaptureIntents.appex"
codesign --force --sign - --entitlements "$entitlements/groups.plist" "$app"

cd "$root/.nsh/out/ios-device"
rm -rf Payload
mkdir -p Payload
cp -R Pennygrid.app Payload/
rm -f ../Pennygrid-unsigned.ipa
zip -qry ../Pennygrid-unsigned.ipa Payload
rm -rf Payload
