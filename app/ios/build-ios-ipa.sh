#!/usr/bin/env bash
# Package the unsigned iOS device IPA (app + App Intents extension).
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
developer_dir="$(xcode-select -p)"

DEVELOPER_DIR="$developer_dir" bash "$root/app/ios/capture-extension/build.sh"

cd "$root/app"
DEVELOPER_DIR="$developer_dir" nsh package --target ios -o .nsh/out/ios-device

cd "$root/app/.nsh/out/ios-device"
rm -rf Payload
mkdir -p Payload
cp -R Wealth.app Payload/
rm -f ../Wealth-unsigned.ipa
zip -qry ../Wealth-unsigned.ipa Payload
rm -rf Payload
