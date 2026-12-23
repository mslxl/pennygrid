#!/usr/bin/env python3
"""Rebuild the unsigned iOS IPA when app sources change, refreshing the served source."""

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IPA = ROOT / "app/.nsh/out/Pennygrid-unsigned.ipa"
APP = ROOT / "app/.nsh/out/ios-device/Pennygrid.app"
SERVE_SCRIPT = ROOT / "app/ios/serve-source.py"
BUILD_SCRIPT = ROOT / "app/ios/build-ios-ipa.sh"

WATCH_PATHS = [
    ROOT / "app/App.tsx",
    ROOT / "app/App.test.tsx",
    ROOT / "app/src",
    ROOT / "app/locales",
    ROOT / "app/ext",
    ROOT / "app/ios/capture-extension",
    ROOT / "app/apple/widgets",
    ROOT / "app/nsh.json",
    ROOT / "app/theme.json",
]
IGNORED_DIRS = {".nsh", "target", "build", "node_modules", ".git"}


def snapshot() -> dict[str, tuple[int, int]]:
    files: dict[str, tuple[int, int]] = {}
    for root in WATCH_PATHS:
        if root.is_file():
            st = root.stat()
            files[str(root)] = (st.st_mtime_ns, st.st_size)
        elif root.is_dir():
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in dirnames if d not in IGNORED_DIRS]
                for name in filenames:
                    path = Path(dirpath) / name
                    try:
                        st = path.stat()
                    except OSError:
                        continue
                    files[str(path)] = (st.st_mtime_ns, st.st_size)
    return files


def changed_files(before: dict[str, tuple[int, int]], after: dict[str, tuple[int, int]]) -> list[str]:
    keys = set(before) | set(after)
    return sorted(k for k in keys if before.get(k) != after.get(k))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=8787, type=int)
    parser.add_argument("--serve", action="store_true", help="Refresh the hosted source files after each rebuild")
    args = parser.parse_args()

    last = snapshot()
    print("Watching app sources for changes (Ctrl-C to stop)…", flush=True)
    try:
        while True:
            time.sleep(1)
            current = snapshot()
            if current == last:
                continue
            time.sleep(0.4)  # let editor saves settle
            current = snapshot()
            if current == last:
                continue
            diff = changed_files(last, current)
            last = current
            shown = ", ".join(os.path.relpath(p, ROOT) for p in diff[:5])
            more = f" (+{len(diff) - 5} more)" if len(diff) > 5 else ""
            print(f"\nChange detected: {shown}{more}\nRebuilding…", flush=True)

            result = subprocess.run(["bash", str(BUILD_SCRIPT)], cwd=ROOT)
            if result.returncode != 0:
                print("Build failed; waiting for the next change.", flush=True)
                continue

            if args.serve:
                subprocess.run(
                    [
                        sys.executable,
                        str(SERVE_SCRIPT),
                        "--prepare",
                        "--ipa",
                        str(IPA),
                        "--app",
                        str(APP),
                        "--port",
                        str(args.port),
                    ],
                    cwd=ROOT,
                )
            print("Rebuilt. Waiting for changes…", flush=True)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
