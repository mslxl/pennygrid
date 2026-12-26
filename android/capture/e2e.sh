#!/usr/bin/env bash
# End-to-end check on an emulator (or a connected device):
#   1. installs Pennygrid and the fixture payment page (our own package),
#   2. goes through the first-launch guide, in Chinese,
#   3. enables the accessibility service and opens the fixture's success page,
#   4. asserts the record form opens filled in and, closed without saving,
#      leaves the ledger unchanged and the page pending,
#   5. opens the form again from the inbox, keeps the entry out of income and
#      spending and budgets, saves, and asserts the entry is in the ledger.
#
# The fixture stands in for Alipay/WeChat; no real payment app or account is
# involved. From the repo root, run:
#   task test-android-capture
#
# The script reinstalls Pennygrid, so emulator app data is cleared first.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$root/../.." && pwd)"
apk="${1:-$repo/.nsh/out/Pennygrid.apk}"
adb="${ADB:-adb}"
package="com.mslxl.pennygrid"
service="$package/com.mslxl.pennygrid.capture.CaptureService"
activity="$package/com.longbridge.nsh.AppActivity"
fixture_package="com.mslxl.pennygrid.capturetest"
fixture_apk="${TMPDIR:-/tmp}/wealth-capture-fixture.apk"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

if [[ ! -f "$apk" ]]; then
  echo "missing $apk; build it with: nix develop -c bash -lc 'nsh package --target android'" >&2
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

# Taps the element with the app's test id, waiting for it to appear.
tap_id() {
  local id="$1" deadline=$((SECONDS + 40)) xml coords
  while ((SECONDS < deadline)); do
    xml="$(dump)" || true
    if coords="$(printf '%s' "$xml" | python3 -I -c '
import re, sys, xml.etree.ElementTree as ET
try:
    root = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(1)
for node in root.iter("node"):
    if node.get("resource-id") == sys.argv[1]:
        x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", node.get("bounds")))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
else:
    sys.exit(1)
' "$id")"; then
      # shellcheck disable=SC2086
      "$adb" shell input tap $coords
      # Let what the tap opens settle before the next look.
      sleep 2
      return 0
    fi
    sleep 1
  done
  echo "timed out waiting for the element '$id'" >&2
  return 1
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

echo "Going through the first-launch guide…"
"$adb" shell am start -W -n "$activity" >/dev/null
tap_id onboarding-next
tap_id language-zh
tap_id onboarding-next
tap_id onboarding-finish

echo "Enabling the accessibility service…"
"$adb" shell settings put secure accessibility_enabled 1
"$adb" shell settings put secure enabled_accessibility_services "$service"

echo "Opening the fixture success page…"
"$adb" shell am force-stop "$fixture_package"
"$adb" shell am start -W -n "$fixture_package/.CaptureFixtureActivity" >/dev/null

echo "Waiting for the record form to open filled in…"
wait_text 'resource-id="keypad-done"'
wait_text 'text="12.34"'
wait_text "好味道餐厅"

echo "Checking that closing it writes nothing and keeps the page pending…"
tap_id record-close
wait_text "待确认记录（1）"
"$adb" shell input keyevent BACK
tap_id tab-activity
wait_text "流水"
assert_absent "好味道餐厅"

echo "Recording the pending page, out of income and spending and budgets…"
tap_id tab-more
tap_id tab-settings
tap_id setting-capture
tap_id capture-record-0
tap_id record-exclude
tap_id record-exclude-income-expense
tap_id record-exclude-budget
tap_id keypad-done
wait_text "已确认并写入账本"
wait_text "待确认记录（0）"

echo "Checking the entry reached the ledger with its marks…"
"$adb" shell input keyevent BACK
tap_id tab-activity
wait_text "好味道餐厅"
wait_text "不计收支 · 不计预算"

echo "Android capture e2e passed."
