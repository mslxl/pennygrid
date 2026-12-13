#!/usr/bin/env bash
# End-to-end check on an emulator (or a connected device):
#   1. installs Wealth and the fixture payment page (our own package),
#   2. enables the accessibility service,
#   3. opens the fixture's success page,
#   4. asserts the page becomes a pending record, the ledger stays unchanged,
#      then confirms and asserts the entry appears in the ledger.
#
# The fixture stands in for Alipay/WeChat; no real payment app or account is
# involved. Run it from the repo root under `nix develop`, e.g.
#   just android-emulator-ready
#   nix develop -c bash app/android/capture/e2e.sh
#
# The script reinstalls Wealth, so emulator app data is cleared first.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$root/../../.." && pwd)"
apk="${1:-$repo/app/.nsh/out/Wealth.apk}"
adb="${ADB:-adb}"
package="com.mslxl.wealth"
service="$package/com.mslxl.wealth.capture.CaptureService"
activity="$package/com.longbridge.nsh.AppActivity"
fixture_package="com.mslxl.wealth.capturetest"
fixture_apk="${TMPDIR:-/tmp}/wealth-capture-fixture.apk"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

if [[ ! -f "$apk" ]]; then
  echo "missing $apk; build it with: nix develop -c bash -lc 'cd app && nsh package --target android'" >&2
  exit 1
fi
if [[ -z "$sdk" ]]; then
  echo "ANDROID_HOME or ANDROID_SDK_ROOT must point at the Android SDK" >&2
  exit 1
fi

"$adb" wait-for-device
for _ in $(seq 1 60); do
  if [[ "$("$adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; then
    break
  fi
  sleep 1
done

cleanup() {
  "$adb" uninstall "$fixture_package" >/dev/null 2>&1 || true
  "$adb" shell settings put secure enabled_accessibility_services "" >/dev/null 2>&1 || true
}
trap cleanup EXIT

dump() {
  "$adb" shell uiautomator dump /sdcard/wealth-capture-e2e.xml >/dev/null 2>&1 || return 1
  "$adb" exec-out cat /sdcard/wealth-capture-e2e.xml
}

wait_text() {
  local needle="$1" deadline=$((SECONDS + 40)) xml
  while ((SECONDS < deadline)); do
    xml="$(dump)" || true
    if [[ "$xml" == *"$needle"* ]]; then
      return 0
    fi
    sleep 1
  done
  echo "timed out waiting for '$needle' on screen" >&2
  return 1
}

tap_text() {
  local needle="$1" attempt xml coords=""
  for attempt in 1 2 3 4; do
    xml="$(dump)" || { echo "could not dump the screen" >&2; exit 1; }
    if coords="$(printf '%s' "$xml" | python3 -I -c '
import re, sys, xml.etree.ElementTree as ET
needle = sys.argv[1]
root = ET.fromstring(sys.stdin.read())
exact, loose = [], []
for node in root.iter("node"):
    text = node.get("text", "")
    desc = node.get("content-desc", "")
    match = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not match:
        continue
    x1, y1, x2, y2 = map(int, match.groups())
    point = ((x1 + x2) // 2, (y1 + y2) // 2)
    if needle in (text, desc):
        exact.append(point)
    elif needle in text + desc and len(text) + len(desc) <= 24:
        loose.append(point)
chosen = (exact or loose)
if not chosen:
    sys.exit(1)
print(*chosen[0])
' "$needle")"; then
      break
    fi
    coords=""
    # The button may be below the fold; scroll the page and look again.
    "$adb" shell input swipe 540 1800 540 700 250
    sleep 1
  done
  if [[ -z "$coords" ]]; then
    echo "no visible node containing '$needle'" >&2
    exit 1
  fi
  # shellcheck disable=SC2086
  "$adb" shell input tap $coords
}

assert_absent() {
  local needle="$1" xml
  xml="$(dump)" || { echo "could not dump the screen" >&2; exit 1; }
  if [[ "$xml" == *"$needle"* ]]; then
    echo "unexpected '$needle' on screen" >&2
    exit 1
  fi
}

echo "Installing $apk (clearing app data)…"
"$adb" uninstall "$package" >/dev/null 2>&1 || true
"$adb" install "$apk" >/dev/null

echo "Building and installing the fixture payment page…"
ANDROID_HOME="$sdk" bash "$root/fixture/build.sh" "$fixture_apk" >/dev/null
"$adb" uninstall "$fixture_package" >/dev/null 2>&1 || true
"$adb" install "$fixture_apk" >/dev/null

echo "Enabling the accessibility service…"
"$adb" shell settings put secure accessibility_enabled 1
"$adb" shell settings put secure enabled_accessibility_services "$service"

echo "Opening the fixture success page…"
"$adb" shell am force-stop "$fixture_package"
"$adb" shell am start -W -n "$fixture_package/.CaptureFixtureActivity" >/dev/null

echo "Waiting for the service to hand the page to Wealth…"
sleep 3
"$adb" shell am start -n "$activity" >/dev/null
tap_text "导入"
wait_text "待确认记录（1）"
wait_text "好味道餐厅"

echo "Checking the ledger is untouched before confirmation…"
tap_text "流水"
sleep 1
assert_absent "好味道餐厅"
tap_text "导入"
wait_text "待确认记录（1）"

echo "Confirming the pending record…"
tap_text "确认记账"
wait_text "已确认并写入账本"

echo "Checking the confirmed entry reached the ledger…"
tap_text "流水"
wait_text "好味道餐厅"

echo "Android capture e2e passed."
