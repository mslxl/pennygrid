# The Android SDK for running the app on an emulator: platform 35, build
# tools, platform tools (adb), the NDK (nsh builds the app's crate for
# Android with it), the emulator and a system image.
#
# The image matches the machine: arm64 on Apple silicon and ARM Linux, x86_64
# elsewhere. `nix run .#android-emulator` creates the AVD on first use and
# starts it.
{ pkgs }:
let
  abi = if pkgs.stdenv.hostPlatform.isAarch64 then "arm64-v8a" else "x86_64";
  api = "35";
  buildTools = "35.0.0";
  ndkVersion = "30.0.16248370";

  sdk = pkgs.androidenv.composeAndroidPackages {
    includeEmulator = true;
    includeSystemImages = true;
    systemImageTypes = [ "google_apis" ];
    abiVersions = [ abi ];
    platformVersions = [ api ];
    buildToolsVersions = [ buildTools ];
    includeNDK = true;
    ndkVersion = ndkVersion;
    includeCmake = false;
  };
in
{
  inherit sdk;

  emulator = pkgs.writeShellApplication {
    name = "wealth-android-emulator";
    runtimeInputs = [
      sdk.androidsdk
      pkgs.jdk21
    ];
    text = ''
      set -euo pipefail

      export ANDROID_HOME="${sdk.androidsdk}/libexec/android-sdk"
      export ANDROID_SDK_ROOT="$ANDROID_HOME"
      export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/${ndkVersion}"
      export ANDROID_USER_HOME="''${ANDROID_USER_HOME:-$HOME/.android}"
      export ANDROID_AVD_HOME="''${ANDROID_AVD_HOME:-$ANDROID_USER_HOME/avd}"
      export ANDROID_EMULATOR_HOME="''${ANDROID_EMULATOR_HOME:-$ANDROID_USER_HOME}"
      mkdir -p "$ANDROID_AVD_HOME"

      if ! avdmanager list avd 2>/dev/null | grep -q "Name: wealth"; then
        echo "Creating the 'wealth' AVD (Android ${api}, ${abi})…" >&2
        echo no | avdmanager create avd \
          --name wealth \
          --package "system-images;android-${api};google_apis;${abi}" \
          --device pixel_7 \
          --force >&2
      fi

      exec emulator -avd wealth -no-snapshot -no-audio -gpu swiftshader_indirect "$@"
    '';
  };
}
