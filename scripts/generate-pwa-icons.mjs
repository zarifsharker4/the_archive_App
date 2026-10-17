#!/usr/bin/env python3
"""One-shot PWA icon generator for "The Archive".

Reproducible source of truth for the app icon. Same spec every run:
  - Background: pure solid pitch black #000000
  - Font: Algerian in pure white #FFFFFF
  - Two lines, stacked vertically and centered:
      top    "The"
      bottom "Archive"

Outputs into public/icons/:
  icon-192x192.png
  icon-512x512.png

Run with:  python3 scripts/generate-pwa-icons.mjs
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(ROOT, "public", "icons")
FONT_PATH = os.path.join(ROOT, "fonts", "Algerian.ttf")

OUTPUTS = [
    ("icon-192x192.png", 192),
    ("icon-512x512.png", 512),
]

BACKGROUND = (0, 0, 0, 255)      # #000000 fully opaque
TEXT_COLOR = (255, 255, 255, 255)  # #FFFFFF fully opaque

font_cache: dict[int, ImageFont.FreeTypeFont] = {}

def font(size_px: int) -> ImageFont.FreeTypeFont:
    key = int(size_px)
    if key not in font_cache:
        font_cache[key] = ImageFont.truetype(FONT_PATH, size=key)
    return font_cache[key]

def render(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), BACKGROUND)
    d = ImageDraw.Draw(img)
    fs = int(size * 0.35)
    fnt = font(fs)
    d.text((size / 2, size * 0.36), "The", font=fnt, fill=TEXT_COLOR, anchor="mm")
    d.text((size / 2, size * 0.70), "Archive", font=fnt, fill=TEXT_COLOR, anchor="mm")
    return img

def main() -> None:
    if not os.path.exists(FONT_PATH):
        raise SystemExit(f"[icon-gen] ERROR: {FONT_PATH} not found.")

    os.makedirs(ICONS_DIR, exist_ok=True)
    print("[icon-gen] target dir:", ICONS_DIR)

    for name, size in OUTPUTS:
        path = os.path.join(ICONS_DIR, name)
        render(size).save(path, "PNG")
        print("[icon-gen] wrote", path, f"{size}x{size}")

    listed = sorted(os.listdir(ICONS_DIR))
    print("[icon-gen] public/icons now contains:", ", ".join(listed))

if __name__ == "__main__":
    main()
