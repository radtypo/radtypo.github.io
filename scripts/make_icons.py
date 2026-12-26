#!/usr/bin/env python3
"""Draw the rad.typo catalogue-grid icons and the link-preview card.

Writes favicon.svg, favicon.ico (16+32), apple-touch-icon.png (180) and
images/og-card.png (1200x630). The grid sits at ~70% of each icon with white
around it, so Google's circular crop keeps all four blocks whole.
After changing an icon, bump ?v=N on the favicon <link>s (see CLAUDE.md); after changing the card, on every
og-card.png address (the pages' og:image and scripts/build_pages.py).

Needs Pillow, fontTools and brotli (the card's name is the logo font, its text the site's IBM Plex Mono).
Usage: python3 scripts/make_icons.py
"""
import base64
import io
import re
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent

# per size: (canvas, offset, square, gap, stroke) — integers so edges stay pixel-exact
SPECS = {16: (16, 3, 4, 2, 1), 32: (32, 5, 10, 2, 2), 180: (180, 28, 56, 12, 11)}


def draw_grid(d, x0, y0, sq, gap, stroke):
    a, b = (x0, y0), (x0 + sq + gap, y0 + sq + gap)
    box = lambda x, y: [x, y, x + sq - 1, y + sq - 1]
    d.rectangle(box(b[0], a[1]), fill="black")                    # top-right filled
    d.rectangle(box(a[0], b[1]), fill="black")                    # bottom-left filled
    d.rectangle(box(a[0], a[1]), outline="black", width=stroke)   # top-left outlined
    d.rectangle(box(b[0], b[1]), outline="black", width=stroke)   # bottom-right outlined


def icon(canvas, off, sq, gap, stroke):
    im = Image.new("RGB", (canvas, canvas), "white")
    draw_grid(ImageDraw.Draw(im), off, off, sq, gap, stroke)
    return im


def plex(weight, size):
    f = TTFont(ROOT / f"fonts/ibm-plex-mono-latin-{weight}-normal.woff2")
    f.flavor = None
    buf = io.BytesIO()
    f.save(buf)
    buf.seek(0)
    return ImageFont.truetype(buf, size)


def logo(size):
    """The logo's letters (Roboto Mono Bold), from the font built into css/fonts.css."""
    f = TTFont(io.BytesIO(base64.b64decode(re.search(r"font/woff2;base64,([^']+)", (ROOT / "css/fonts.css").read_text())[1])))
    f.flavor = None
    buf = io.BytesIO()
    f.save(buf)
    buf.seek(0)
    return ImageFont.truetype(buf, size)


ims = {s: icon(*SPECS[s]) for s in SPECS}
ims[180].save(ROOT / "apple-touch-icon.png", optimize=True)
ims[32].save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32)], append_images=[ims[16]])
(ROOT / "favicon.svg").write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">\n'
    '  <rect width="32" height="32" fill="#fff"/>\n'
    '  <rect x="6" y="6" width="8" height="8" fill="#fff" stroke="#000" stroke-width="2"/>\n'
    '  <rect x="17" y="5" width="10" height="10" fill="#000"/>\n'
    '  <rect x="5" y="17" width="10" height="10" fill="#000"/>\n'
    '  <rect x="18" y="18" width="8" height="8" fill="#fff" stroke="#000" stroke-width="2"/>\n'
    '</svg>\n'
)

# link-preview card: grid + wordmark + tagline, left-aligned like the site
card = Image.new("RGB", (1200, 630), "white")
d = ImageDraw.Draw(card)
draw_grid(d, 100, 150, 70, 14, 14)  # 154px grid
name = logo(112)
d.text((100 - round(112 * 287 / 2048), 350), "rad.typo", font=name, fill="black")  # less the space before the r, so it lines up with the grid
small = plex(400, 30)
d.text((99, 500), "songs, poems, paintings and books.", font=small, fill="#666")
d.text((99, 545), "made with friends in derry. powered by the sun.", font=small, fill="#666")
card.save(ROOT / "images/og-card.png", optimize=True)
print("icons + images/og-card.png written")
