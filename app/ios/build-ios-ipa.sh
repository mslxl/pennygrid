#!/usr/bin/env bash
# Package the unsigned iOS device IPA (app + App Intents and widget extensions).
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
developer_dir="$(xcode-select -p)"

DEVELOPER_DIR="$developer_dir" bash "$root/app/ios/capture-extension/build.sh"
DEVELOPER_DIR="$developer_dir" bash "$root/app/apple/widgets/build.sh" ios

cd "$root/app"
DEVELOPER_DIR="$developer_dir" nsh package --target ios -o .nsh/out/ios-device

# SideStore signs the app again and registers the app groups it finds in the
# entitlements, which only a signature can carry: an ad hoc one names them.
entitlements="$(mktemp -d "${TMPDIR:-/tmp}/wealth-entitlements.XXXXXX")"
trap 'rm -rf "$entitlements"' EXIT
plutil -extract ios.entitlements xml1 -o "$entitlements/groups.plist" nsh.json
app="$root/app/.nsh/out/ios-device/Pennygrid.app"
codesign --force --sign - --entitlements "$entitlements/groups.plist" "$app/PlugIns/WealthWidgets.appex"
codesign --force --sign - "$app/PlugIns/CaptureIntents.appex"
codesign --force --sign - --entitlements "$entitlements/groups.plist" "$app"

cd "$root/app/.nsh/out/ios-device"
rm -rf Payload
mkdir -p Payload
cp -R Pennygrid.app Payload/
rm -f ../Pennygrid-unsigned.ipa
zip -qry ../Pennygrid-unsigned.ipa Payload
rm -rf Payload
