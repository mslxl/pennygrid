#!/usr/bin/env bash
# Builds the WidgetKit extension that nsh carries in the iOS and macOS apps:
#   build.sh ios    the simulator and, with its SDK installed, device builds
#   build.sh macos  this Mac's architecture
# It needs Xcode (`DEVELOPER_DIR`), as the App Intents extension does.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
sources=(AppGroup SnapshotStore Samples Configuration FaceView WealthWidgets)
xcode_build="$(xcodebuild -version | awk '/Build version/ { print $3 }')"
toolchain="$(xcode-select -p)/Toolchains/XcodeDefault.xctoolchain"

# build <sdk name> <target triple> <deployment target> <CFBundleSupportedPlatforms> <platform family>
build() {
  local sdk_name="$1" target="$2" minimum="$3" platform="$4" family="$5"
  local bundle="$root/build/$sdk_name/WealthWidgets.appex" work="$root/build/$sdk_name/work"
  local contents="$bundle" resources="$bundle" binaries="$bundle"
  if [[ "$sdk_name" == macosx ]]; then
    contents="$bundle/Contents" resources="$bundle/Contents/Resources" binaries="$bundle/Contents/MacOS"
  fi
  local sdk
  sdk="$(xcrun --sdk "$sdk_name" --show-sdk-path)"
  rm -rf "$bundle" "$work"
  mkdir -p "$resources" "$binaries" "$work"

  local files=() objects=()
  local name
  for name in "${sources[@]}"; do
    files+=("$root/$name.swift")
    objects+=("$work/$name.o")
  done
  (
    cd "$work"
    # Separate compile and link jobs, or no .swiftconstvalues are written: the
    # metadata processor below finds the widgets' settings in them.
    xcrun --sdk "$sdk_name" swiftc -parse-as-library -O -application-extension \
      -module-name WealthWidgets -target "$target" -sdk "$sdk" \
      -emit-const-values \
      -Xfrontend -const-gather-protocols-file \
      -Xfrontend "$root/../../ios/capture-extension/const-protocols.json" \
      "${files[@]}" -c
    # An app extension starts in Foundation, not in `main`.
    xcrun --sdk "$sdk_name" swiftc -O -application-extension \
      -module-name WealthWidgets -target "$target" -sdk "$sdk" "${objects[@]}" \
      -framework WidgetKit -framework SwiftUI -framework AppIntents \
      -Xlinker -e -Xlinker _NSExtensionMain \
      -o "$binaries/WealthWidgets"
  )

  cp "$root/Info.plist" "$contents/Info.plist"
  cp -R "$root"/*.lproj "$resources/"
  plutil -insert CFBundleSupportedPlatforms -json "[\"$platform\"]" "$contents/Info.plist"
  if [[ "$sdk_name" == macosx ]]; then
    plutil -insert LSMinimumSystemVersion -string "$minimum" "$contents/Info.plist"
  else
    plutil -insert MinimumOSVersion -string "$minimum" "$contents/Info.plist"
    plutil -insert UIDeviceFamily -json '[1, 2]' "$contents/Info.plist"
  fi

  printf '%s\n' "${files[@]}" > "$work/sources.txt"
  printf '%s\n' "$work"/*.swiftconstvalues > "$work/const-values.txt"
  "$toolchain/usr/bin/appintentsmetadataprocessor" \
    --output "$resources" \
    --toolchain-dir "$toolchain" \
    --module-name WealthWidgets \
    --sdk-root "$sdk" \
    --xcode-version "$xcode_build" \
    --platform-family "$family" \
    --deployment-target "$minimum" \
    --target-triple "$target" \
    --source-file-list "$work/sources.txt" \
    --swift-const-vals-list "$work/const-values.txt" \
    --quiet-warnings
  echo "built $bundle"
}

case "${1:-}" in
  ios)
    build iphonesimulator arm64-apple-ios18.0-simulator 18.0 iPhoneSimulator iOS
    if xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1; then
      build iphoneos arm64-apple-ios18.0 18.0 iPhoneOS iOS
    fi
    ;;
  macos) build macosx "$(uname -m)-apple-macos14.0" 14.0 MacOSX macOS ;;
  *)
    echo "usage: build.sh ios|macos" >&2
    exit 2
    ;;
esac
