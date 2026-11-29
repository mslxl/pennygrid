# The iOS simulator launcher. Xcode and its simulator runtime are Apple's and
# cannot be packaged; this boots the simulator the app runs in and opens the
# Simulator app. `nsh run --target ios` then installs the app on the booted
# device.
{ pkgs }:
pkgs.writeShellApplication {
  name = "wealth-ios-simulator";
  runtimeInputs = [ pkgs.python3 ];
  text = ''
    set -euo pipefail

    if ! xcode-select -p >/dev/null 2>&1; then
      echo "Xcode is required: install it from the App Store, then run" >&2
      echo "  sudo xcode-select --switch /Applications/Xcode.app" >&2
      exit 1
    fi

    device=$(python3 - <<'PY'
    import json, subprocess, sys

    data = json.loads(subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"]))
    devices = [d for runtime in data["devices"].values() for d in runtime]
    booted = [d for d in devices if d["state"] == "Booted"]
    if booted:
        print(booted[0]["udid"])
        raise SystemExit
    iphones = [d for d in devices if d["name"].startswith("iPhone")]
    if not iphones:
        print("no iPhone simulator runtime: run `xcodebuild -downloadPlatform iOS`", file=sys.stderr)
        raise SystemExit(1)
    print(iphones[0]["udid"])
    PY
    )

    xcrun simctl bootstatus "$device" -b
    # Recent Xcodes ship the simulator UI as Simulator.app or DeviceHub.app,
    # at a path Spotlight may not know; the booted device works without it.
    for candidate in \
      "$(xcode-select -p)/Applications/Simulator.app" \
      "$(xcode-select -p)/Applications/DeviceHub.app" \
      "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app"
    do
      if [ -d "$candidate" ]; then
        open "$candidate" || true
        break
      fi
    done
    echo "iOS simulator $device is booted"
  '';
}
