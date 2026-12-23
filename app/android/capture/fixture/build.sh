#!/usr/bin/env bash
# Builds the emulator-only payment-page fixture APK. The package
# com.mslxl.pennygrid.capturetest is our own; it stands in for a payment app so
# e2e.sh can produce a success page without touching a real account.
#
# Usage: fixture/build.sh [output.apk]
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
out="${1:-${TMPDIR:-/tmp}/wealth-capture-fixture.apk}"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" ]]; then
  echo "ANDROID_HOME or ANDROID_SDK_ROOT must point at the Android SDK" >&2
  exit 1
fi

android_jar=""
for api in 36 35 34; do
  candidate="$sdk/platforms/android-$api/android.jar"
  if [[ -f "$candidate" ]]; then
    android_jar="$candidate"
    break
  fi
done
if [[ -z "$android_jar" ]]; then
  echo "no android.jar under $sdk/platforms (install an SDK platform)" >&2
  exit 1
fi

tools="$(find -L "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
for tool in aapt2 d8 apksigner; do
  if [[ ! -x "$tools/$tool" ]]; then
    echo "missing $tool under $tools" >&2
    exit 1
  fi
done

stage="$(mktemp -d "${TMPDIR:-/tmp}/wealth-capture-fixture-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/classes"
javac --release 11 -Xlint:-options -classpath "$android_jar" \
  -d "$stage/classes" $(find "$root/src" -name '*.java')

mkdir -p "$stage/dex"
"$tools/d8" --lib "$android_jar" --min-api 26 --output "$stage/dex" \
  $(find "$stage/classes" -name '*.class')

"$tools/aapt2" link -o "$stage/unsigned.apk" \
  -I "$android_jar" \
  --manifest "$root/AndroidManifest.xml" \
  --min-sdk-version 26 --target-sdk-version 35

(cd "$stage/dex" && zip -q -j "$stage/unsigned.apk" classes.dex)

keytool -genkeypair -noprompt \
  -keystore "$stage/debug.jks" -storepass android -keypass android \
  -alias fixture -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Pennygrid Capture Fixture" >/dev/null 2>&1

"$tools/apksigner" sign \
  --ks "$stage/debug.jks" --ks-pass pass:android --key-pass pass:android \
  --out "$out" "$stage/unsigned.apk"

echo "built $out"
