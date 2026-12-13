#!/usr/bin/env bash
# Builds app/android/capture.aar, the accessibility-service bridge that nsh
# merges into the Android package. Run it from `nix develop` (or any shell with
# ANDROID_HOME and a JDK), then `nsh package --target android`.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
out="$root/../capture.aar"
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

stage="$(mktemp -d "${TMPDIR:-/tmp}/wealth-capture-aar.XXXXXX")"
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/classes"
javac --release 11 -Xlint:-options -classpath "$android_jar" \
  -d "$stage/classes" $(find "$root/src" -name '*.java')
jar --create --file "$stage/classes.jar" -C "$stage/classes" .

cp "$root/AndroidManifest.xml" "$root/R.txt" "$stage/"
cp -R "$root/res" "$stage/res"
(
  cd "$stage"
  rm -f "$out"
  zip -q -r "$out" AndroidManifest.xml R.txt res classes.jar
)
echo "built $out"
