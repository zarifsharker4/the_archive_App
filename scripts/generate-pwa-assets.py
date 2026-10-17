#!/usr/bin/env python3
"""Generates the PNG assets PWABuilder/App Store packaging requires.

The app's only bundled artwork is `public/the-archive-badge.svg`, and neither
PWABuilder nor the Microsoft/Android stores accept SVG for icons or screenshots.
This script rasterises the same visual language (OLED black, red chrome frame,
extruded wordmark) into:

    public/icons/icon-192x192.png   any+maskable app icon
    public/icons/icon-512x512.png   any+maskable app icon
    public/screenshots/mobile.png   1080x1920, form_factor "narrow"
    public/screenshots/desktop.png  1920x1080, form_factor "wide"

Icons keep every mark inside the central 80% safe circle so the single
"any maskable" entry survives Android's circle/squircle cropping.

Run: python3 scripts/generate-pwa-assets.py
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "public", "icons")
SHOT_DIR = os.path.join(ROOT, "public", "screenshots")

BG_TOP = (28, 5, 7)
BG_BOTTOM = (7, 2, 3)
RED = (224, 20, 35)
RED_BRIGHT = (255, 30, 45)
RED_DIM = (143, 11, 22)
CREAM = (255, 154, 161)
AMBER = (255, 140, 26)


def font(size: int) -> ImageFont.FreeTypeFont:
    # Pillow >= 10.1 bundles a scalable font, so this works on hosts with no
    # system fonts installed.
    return ImageFont.load_default(size=size)


def text_center(draw: ImageDraw.ImageDraw, xy, text, fnt, fill, spacing=0):
    x, y = xy
    if spacing:
        widths = [draw.textlength(ch, font=fnt) for ch in text]
        total = sum(widths) + spacing * (len(text) - 1)
        cx = x - total / 2
        for ch, w in zip(text, widths):
            draw.text((cx, y), ch, font=fnt, fill=fill)
            cx += w + spacing
        return total
    draw.text((x, y), text, font=fnt, fill=fill, anchor="mm")
    return draw.textlength(text, font=fnt)


def vertical_gradient(size, top, bottom):
    w, h = size
    grad = Image.new("RGB", (1, h))
    px = grad.load()
    for y in range(h):
        t = y / max(1, h - 1)
        px[0, y] = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return grad.resize((w, h), Image.BILINEAR)


def draw_icon(px: int) -> Image.Image:
    """Brand mark at `px` pixels. Drawn at 4x and downsampled for clean edges."""
    s = px * 4
    img = vertical_gradient((s, s), BG_TOP, BG_BOTTOM).convert("RGBA")
    d = ImageDraw.Draw(img)

    # Chrome frame — kept well inside the maskable safe circle.
    inset = round(s * 0.13)
    d.rectangle(
        [inset, inset, s - inset, s - inset],
        outline=RED_DIM,
        width=max(2, round(s * 0.016)),
    )
    inset2 = inset + round(s * 0.03)
    d.rectangle(
        [inset2, inset2, s - inset2, s - inset2],
        outline=RED,
        width=max(1, round(s * 0.007)),
    )

    # Extruded monogram: the archival "A" reads at 48px where "ARCHIVE" cannot.
    layers = [(12, (58, 5, 10)), (9, (85, 7, 14)), (6, (111, 9, 18)), (3, (143, 11, 22))]
    mono = font(round(s * 0.46))
    for dy, colour in layers:
        d.text(
            (s / 2, s / 2),
            "A",
            font=mono,
            fill=colour,
            anchor="mm",
            stroke_width=round(s * 0.012),
            stroke_fill=colour,
        )
    d.text(
        (s / 2, s / 2),
        "A",
        font=mono,
        fill=RED_BRIGHT,
        anchor="mm",
        stroke_width=round(s * 0.008),
        stroke_fill=CREAM,
    )

    # 80s chrome stripes, faded at the ends like the SVG's gradient stripes.
    stripe_y = s * 0.205
    for i in range(round(s * 0.34)):
        t = i / max(1, round(s * 0.34) - 1)
        alpha = round(255 * (1 - abs(t - 0.5) * 2) * 0.55)
        colour = AMBER if 0.35 < t < 0.65 else RED_BRIGHT
        x = s * 0.33 + i
        d.line([(x, stripe_y), (x, stripe_y + max(2, s * 0.008))], fill=colour + (alpha,))
        d.line(
            [(x, s - stripe_y - max(2, s * 0.008)), (x, s - stripe_y)],
            fill=colour + (alpha,),
        )

    return img.resize((px, px), Image.LANCZOS)


def rounded(draw, box, radius, fill):
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def draw_mobile_shot() -> Image.Image:
    w, h = 1080, 1920
    img = vertical_gradient((w, h), (18, 4, 5), (5, 1, 2)).convert("RGBA")
    d = ImageDraw.Draw(img)

    d.rectangle([0, 0, w, 12], fill=RED)
    text_center(d, (w / 2, 190), "THE", font(76), CREAM, spacing=34)
    text_center(d, (w / 2, 300), "ARCHIVE", font(104), RED_BRIGHT, spacing=6)
    d.rectangle([120, 412, w - 120, 418], fill=AMBER)
    text_center(
        d,
        (w / 2, 450),
        "DROPS ON PURE OLED BLACK",
        font(30),
        (200, 200, 200),
        spacing=4,
    )

    y = 560
    for title, sub in [
        ("NEW DROP", "compress · tag · lock"),
        ("GLOBAL GRID", "every device can retrieve"),
        ("GHOST INBOX", "PIN-locked delivery"),
        ("COMMUNITY", "verified handles only"),
    ]:
        rounded(d, [70, y, w - 70, y + 210], 28, (16, 4, 6))
        d.rounded_rectangle([70, y, w - 70, y + 210], radius=28, outline=(70, 12, 18), width=3)
        d.text((110, y + 52), title, font=font(44), fill=RED_BRIGHT)
        d.text((110, y + 120), sub, font=font(30), fill=(170, 170, 170))
        y += 240

    text_center(d, (w / 2, h - 120), "THE ARCHIVE", font(28), (120, 70, 75), spacing=10)
    return img.convert("RGB")


def draw_desktop_shot() -> Image.Image:
    w, h = 1920, 1080
    img = vertical_gradient((w, h), (18, 4, 5), (5, 1, 2)).convert("RGB")
    d = ImageDraw.Draw(img)

    # Sidebar
    d.rectangle([0, 0, 380, h], fill=(13, 3, 4))
    d.rectangle([378, 0, 382, h], fill=(70, 12, 18))
    text_center(d, (190, 110), "THE", font(40), CREAM, spacing=16)
    text_center(d, (190, 205), "ARCHIVE", font(52), RED_BRIGHT, spacing=2)
    nav = ["Grid", "New Drop", "Vault", "Community", "Ghost Inbox", "Settings"]
    ny = 330
    for i, item in enumerate(nav):
        if i == 0:
            d.rounded_rectangle([40, ny - 26, 340, ny + 34], radius=14, fill=(30, 6, 9))
            d.rectangle([40, ny - 26, 46, ny + 34], fill=RED_BRIGHT)
        d.text((76, ny), item, font=font(30), fill=(235, 235, 235) if i == 0 else (150, 150, 150))
        ny += 84

    # Header
    d.rectangle([382, 0, w, 8], fill=RED)
    d.text((460, 90), "GLOBAL GRID", font=font(54), fill=(240, 240, 240))
    d.text((460, 160), "@air_pg · verified", font=font(26), fill=(255, 120, 130))

    # Grid of drops
    gx, gy = 460, 250
    for row in range(3):
        for col in range(4):
            x = gx + col * 340
            y = gy + row * 250
            rounded(d, [x, y, x + 300, y + 210], 20, (17, 4, 6))
            d.rounded_rectangle([x, y, x + 300, y + 210], radius=20, outline=(60, 10, 16), width=2)
            d.text((x + 24, y + 28), f"drop_{row * 4 + col + 1:02d}", font=font(26), fill=(225, 225, 225))
            d.rectangle([x + 24, y + 150, x + 180, y + 158], fill=(RED_BRIGHT if col % 2 == 0 else AMBER))
            d.text((x + 24, y + 174), "12.4 MB · pinned", font=font(20), fill=(120, 120, 120))

    text_center(d, (w / 2 + 190, h - 60), "THE ARCHIVE · EST 1983", font(24), (120, 70, 75), spacing=8)
    return img


def main() -> None:
    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(SHOT_DIR, exist_ok=True)

    for size in (192, 512, 180, 32):
        icon = draw_icon(size)
        name = "apple-touch-icon.png" if size == 180 else (
            "favicon-32x32.png" if size == 32 else f"icon-{size}x{size}.png"
        )
        path = os.path.join(ICON_DIR, name)
        icon.save(path, "PNG", optimize=True)
        print(f"wrote {os.path.relpath(path, ROOT)} ({size}x{size})")

    mobile = draw_mobile_shot()
    mobile.save(os.path.join(SHOT_DIR, "mobile.png"), "PNG", optimize=True)
    print("wrote public/screenshots/mobile.png (1080x1920)")

    desktop = draw_desktop_shot()
    desktop.save(os.path.join(SHOT_DIR, "desktop.png"), "PNG", optimize=True)
    print("wrote public/screenshots/desktop.png (1920x1080)")


if __name__ == "__main__":
    main()
