#!/usr/bin/env bash
# Builds the App Intents extension nsh merges into the iOS app. It uses the
# Xcode toolchain: `DEVELOPER_DIR` must point at Xcode (the nix dev shell points
# it at a macOS-only SDK).
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
group="$root/../../apple/widgets/AppGroup.swift"
sources=("$group" "$root/CaptureCore.swift" "$root/CaptureIntents.swift")

if ! xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1; then
  echo "no iOS simulator SDK; run with DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer" >&2
  exit 1
fi

xcode_build="$(xcodebuild -version | awk '/Build version/ { print $3 }')"
toolchain="$(xcode-select -p)/Toolchains/XcodeDefault.xctoolchain"

build() {
  local target="$1" sdk="$2" bundle="$3" work="$4"
  # swiftc writes one <source>.swiftconstvalues per input into the working
  # directory; appintentsmetadataprocessor reads that list to build
  # Metadata.appintents, which is how Shortcuts discovers the intents.
  rm -rf "$work" "$bundle"
  mkdir -p "$bundle" "$work"
  (
    cd "$work"
    # Compile and link separately: the driver only writes .swiftconstvalues for
    # compile jobs, not for a combined compile-and-link invocation.
    swiftc -parse-as-library -O \
      -module-name CaptureIntents \
      -target "$target" -sdk "$sdk" \
      -emit-const-values-path "$work/CaptureIntents.swiftconstvalues" \
      -const-gather-protocols-list "$root/const-protocols.json" \
      "${sources[@]}" -c
    swiftc -O \
      -module-name CaptureIntents \
      -target "$target" -sdk "$sdk" \
      "$work/AppGroup.o" "$work/CaptureCore.o" "$work/CaptureIntents.o" \
      -framework AppIntents -framework ExtensionFoundation \
      -framework Vision -framework ImageIO -framework UniformTypeIdentifiers \
      -o "$bundle/CaptureIntents"
  )
  cp "$root/Info.plist" "$bundle/Info.plist"
  for lproj in "$root"/*.lproj; do
    [ -d "$lproj" ] && cp -R "$lproj" "$bundle/"
  done
  case "$target" in
    *simulator) plutil -replace CFBundleSupportedPlatforms -json '["iPhoneSimulator"]' "$bundle/Info.plist" ;;
    *) plutil -replace CFBundleSupportedPlatforms -json '["iPhoneOS"]' "$bundle/Info.plist" ;;
  esac

  printf '%s\n' "${sources[@]}" > "$work/sources.txt"
  printf '%s\n' \
    "$work/AppGroup.swiftconstvalues" \
    "$work/CaptureCore.swiftconstvalues" \
    "$work/CaptureIntents.swiftconstvalues" > "$work/const-values.txt"
  "$toolchain/usr/bin/appintentsmetadataprocessor" \
    --output "$bundle" \
    --toolchain-dir "$toolchain" \
    --module-name CaptureIntents \
    --sdk-root "$sdk" \
    --xcode-version "$xcode_build" \
    --platform-family iOS \
    --deployment-target 18.0 \
    --target-triple "$target" \
    --source-file-list "$work/sources.txt" \
    --swift-const-vals-list "$work/const-values.txt" \
    --quiet-warnings
}

sim_sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
build "arm64-apple-ios18.0-simulator" "$sim_sdk" \
  "$root/build/iphonesimulator/CaptureIntents.appex" "$root/build/constvals-simulator"

if xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1; then
  device_sdk="$(xcrun --sdk iphoneos --show-sdk-path)"
  build "arm64-apple-ios18.0" "$device_sdk" \
    "$root/build/iphoneos/CaptureIntents.appex" "$root/build/constvals-device"
fi

# A macOS harness for the same OCR and pennygrid:// payload code, used by e2e.sh.
mkdir -p "$root/build"
swiftc -parse-as-library -O \
  -module-name CaptureSelfTest \
  -sdk "$(xcrun --sdk macosx --show-sdk-path)" \
  -framework AppKit -framework Vision -framework ImageIO -framework UniformTypeIdentifiers \
  "$group" "$root/CaptureCore.swift" "$root/SelfTest.swift" \
  -o "$root/build/capture-selftest"

echo "built $root/build/iphonesimulator/CaptureIntents.appex"
echo "built $root/build/capture-selftest"
