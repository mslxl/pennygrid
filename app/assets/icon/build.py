#!/usr/bin/env python3
"""Draws the app icon: days of the spending heatmap, the latest one a coin.

It carries no letters, so it outlives the app's name. Run it with
`nix shell nixpkgs#librsvg -c python3 app/assets/icon/build.py` after a change.
"""
import pathlib
import subprocess

HERE = pathlib.Path(__file__).parent
CARD, PAPER, COIN = "#171512", "#f7f5f0", "#d9a441"
OPACITY = [[0.22, 0.22, 1], [0.22, 0.5, 0.8], [0.5, 0.8, 1]]


def cells(side, paper=PAPER, coin=COIN):
    """The 3×3 grid, `side` wide, in the middle of the 1024 canvas."""
    size = side * 0.296
    step = (side - size) / 2
    start = (1024 - side) / 2
    out = ""
    for row in range(3):
        for column in range(3):
            is_coin = (row, column) == (0, 2)
            out += (
                f'<rect x="{start + column * step:.1f}" y="{start + row * step:.1f}" '
                f'width="{size:.1f}" height="{size:.1f}" rx="{size * (0.5 if is_coin else 0.27):.1f}" '
                f'fill="{coin if is_coin else paper}" opacity="{OPACITY[row][column]}"/>'
            )
    return out


def write(name, body):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">{body}</svg>'
    subprocess.run(
        ["rsvg-convert", "-w", "1024", "-o", HERE / f"{name}.png"], input=svg.encode(), check=True
    )


# iOS rounds the corners itself.
write("icon", f'<rect width="1024" height="1024" fill="{CARD}"/>{cells(540)}')
# macOS expects the rounded tile and its margin in the image.
write("macos", f'<rect x="100" y="100" width="824" height="824" rx="185" fill="{CARD}"/>{cells(440)}')
# Android crops the layers to the launcher's shape: only the middle 66/108 is safe.
write("android-foreground", cells(400))
write("android-monochrome", cells(400, "#ffffff", "#ffffff"))
