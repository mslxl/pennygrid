#!/usr/bin/env python3
"""Host an unsigned iOS IPA and a SideStore/AltStore source manifest on the LAN."""

import argparse
import functools
import http.server
import ipaddress
import json
import plistlib
import re
import shutil
import socket
import struct
import subprocess
import sys
import zlib
from datetime import datetime, timezone
from pathlib import Path


def _interface_addresses() -> list[tuple[str, str]]:
    """(interface, IPv4) pairs from the OS, skipping point-to-point links (VPNs)."""
    if sys.platform == "darwin":
        try:
            out = subprocess.check_output(["ifconfig"], text=True, errors="ignore")
        except (OSError, subprocess.CalledProcessError):
            return []
        pairs = []
        current = None
        for line in out.splitlines():
            header = re.match(r"^(\S+?): flags=", line)
            if header:
                current = header.group(1)
                continue
            if current is None or "inet " not in line or "inet6 " in line:
                continue
            match = re.search(r"inet (?:addr:)?(\d+\.\d+\.\d+\.\d+)", line)
            if match:
                pairs.append((current, match.group(1)))
        return pairs
    try:
        out = subprocess.check_output(["ip", "-4", "-o", "addr", "show"], text=True)
    except (OSError, subprocess.CalledProcessError):
        return []
    pairs = []
    for line in out.splitlines():
        match = re.match(r"^\d+:\s+(\S+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)/", line)
        if match:
            pairs.append((match.group(1), match.group(2)))
    return pairs


def lan_ip() -> str:
    candidates = []
    for name, addr in _interface_addresses():
        if name == "lo0" or name.startswith(("utun", "tun", "tap", "wg", "zt", "awdl", "llw", "bridge", "docker")):
            continue
        ip = ipaddress.ip_address(addr)
        if ip.is_loopback or ip.is_link_local or not ip.is_private:
            continue
        candidates.append((0 if name.startswith(("en", "eth", "wlan")) else 1, name, addr))
    if candidates:
        return min(candidates)[2]

    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            if not ip.startswith("127."):
                return ip
    except OSError:
        pass
    return "127.0.0.1"


def write_icon(path: Path, size: int = 512) -> None:
    """A plain dark icon with a white W, so the source has a valid iconURL."""
    bg = (0x12, 0x10, 0x0E)
    fg = (0xFB, 0xFA, 0xF7)
    points = [(0.23, 0.29), (0.39, 0.72), (0.50, 0.43), (0.61, 0.72), (0.77, 0.29)]
    segments = list(zip(points, points[1:]))
    half_width = 0.055

    def on_stroke(u: float, v: float) -> bool:
        for (x1, y1), (x2, y2) in segments:
            dx, dy = x2 - x1, y2 - y1
            t = max(0.0, min(1.0, ((u - x1) * dx + (v - y1) * dy) / (dx * dx + dy * dy)))
            if ((u - (x1 + t * dx)) ** 2 + (v - (y1 + t * dy)) ** 2) <= half_width**2:
                return True
        return False

    raw = bytearray()
    for y in range(size):
        raw.append(0)  # PNG filter: none
        v = (y + 0.5) / size
        for x in range(size):
            u = (x + 0.5) / size
            r, g, b = fg if on_stroke(u, v) else bg
            raw.extend((r, g, b, 255))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def build_manifest(app_dir: Path, ipa: Path, base_url: str, icon_name: str) -> dict:
    with (app_dir / "Info.plist").open("rb") as f:
        info = plistlib.load(f)

    bundle_id = info["CFBundleIdentifier"]
    name = info.get("CFBundleDisplayName") or info.get("CFBundleName") or "Pennygrid"
    version = info.get("CFBundleShortVersionString", "1.0.0")
    build = str(info.get("CFBundleVersion", "1"))
    min_os = info.get("MinimumOSVersion", "15.0")
    privacy = {
        key: value
        for key, value in info.items()
        if key.endswith("UsageDescription") and isinstance(value, str)
    }

    return {
        "name": name,
        "subtitle": "Local-first portfolio tracker",
        "description": f"{name} — a local-first portfolio tracker.",
        "iconURL": f"{base_url}/{icon_name}",
        "website": base_url,
        "tintColor": "#12100E",
        "featuredApps": [bundle_id],
        "apps": [
            {
                "name": name,
                "bundleIdentifier": bundle_id,
                "developerName": "mslxl",
                "subtitle": "Local-first portfolio tracker",
                "localizedDescription": "Track accounts, records and reports locally.",
                "iconURL": f"{base_url}/{icon_name}",
                "tintColor": "#12100E",
                "category": "utilities",
                "screenshots": [],
                "versions": [
                    {
                        "version": version,
                        "buildVersion": build,
                        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "localizedDescription": f"{name} {version}.",
                        "downloadURL": f"{base_url}/{ipa.name}",
                        "size": ipa.stat().st_size,
                        "minOSVersion": min_os,
                    }
                ],
                "appPermissions": {
                    "entitlements": [],
                    "privacy": privacy,
                },
            }
        ],
    }


def prepare(ipa_source: Path, app_dir: Path, port: int) -> tuple[Path, str]:
    serve_dir = ipa_source.parent / "ios-source"
    serve_dir.mkdir(parents=True, exist_ok=True)
    base_url = f"http://{lan_ip()}:{port}"

    ipa = serve_dir / ipa_source.name
    if ipa.resolve() != ipa_source.resolve():
        tmp = serve_dir / f".{ipa.name}.tmp"
        shutil.copyfile(ipa_source, tmp)
        tmp.replace(ipa)

    write_icon(serve_dir / "icon.png")

    manifest = build_manifest(app_dir, ipa, base_url, "icon.png")
    manifest_path = serve_dir / "source.json"
    tmp_manifest = serve_dir / ".source.json.tmp"
    tmp_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    tmp_manifest.replace(manifest_path)
    return serve_dir, base_url


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ipa", required=True, type=Path)
    parser.add_argument("--app", required=True, type=Path, help="Path to the built .app bundle")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", default=8787, type=int)
    parser.add_argument(
        "--prepare",
        action="store_true",
        help="Refresh the served IPA and source.json, then exit without starting the server",
    )
    args = parser.parse_args()

    serve_dir, base_url = prepare(args.ipa, args.app, args.port)
    ipa = serve_dir / args.ipa.name
    if args.prepare:
        print(f"Updated {serve_dir} for {base_url}/source.json", flush=True)
        return

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(serve_dir))
    with http.server.ThreadingHTTPServer((args.host, args.port), handler) as httpd:
        print(f"Serving {serve_dir} on {args.host}:{args.port}", flush=True)
        print(f"  SideStore source: {base_url}/source.json", flush=True)
        print(f"  IPA:              {base_url}/{ipa.name}", flush=True)
        print("Press Ctrl-C to stop.", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
