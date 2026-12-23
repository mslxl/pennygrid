#!/usr/bin/env bash
# Builds app/android/capture.aar, the accessibility-service bridge and the
# home-screen widgets that nsh merges into the Android package. Run it from `nix develop` (or any shell with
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

# nsh generates the real `R` from R.txt when it packages the app. The sources
# compile against this stand-in, whose fields are not constants, so javac
# leaves them to be read at run time; it does not go into the library.
mkdir -p "$stage/r-src" "$stage/r-classes" "$stage/classes"
awk '
  { fields[$2] = fields[$2] "        public static int " $3 ";\n" }
  END {
    print "package com.mslxl.pennygrid.capture;\npublic final class R {"
    for (type in fields) printf "    public static final class %s {\n%s    }\n", type, fields[type]
    print "}"
  }' "$root/R.txt" > "$stage/r-src/R.java"
javac --release 11 -Xlint:-options -d "$stage/r-classes" "$stage/r-src/R.java"

javac --release 11 -Xlint:-options -classpath "$android_jar:$stage/r-classes" \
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
