#!/usr/bin/env python3
"""Thumbnails for the homepage's image view ("list · images").

For every linked homepage entry with artwork, writes
  images/thumbs/<kind>-<slug>.png   1-bit dithered, 256px square: what the grid shows (~8 KB)
  images/thumbs/<kind>-<slug>.jpg   colour, 384px square: loaded only on desktop hover
and data/thumbs.json, mapping each entry's link to its two files. Entries without
artwork (the essay) get no thumbnail and show as a text tile instead.

Run after adding content (needs Pillow):  python3 scripts/build_thumbs.py
A thumbnail is only rebuilt when its source image is newer, so reruns are quick
(delete images/thumbs/ to rebuild everything after changing how crops are made).
Paintings (entries with releaseArtwork) are cropped to their painted area, not the sheet.
"""
import json
import re
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "images" / "thumbs"
DITHER_PX, COLOUR_PX = 256, 384


def artwork(kind, entry):
    """The entry's main image path (site-absolute), whichever field its data file uses."""
    art = entry.get("artwork") or entry.get("releaseArtwork")
    if not art:
        first = (entry.get("carousel") or [{}])[0]
        art = first.get("src") if first.get("type", "image") == "image" else None
    if art and not art.startswith("/"):
        art = "/images/" + art
    return art


def painted_box(im):
    """The painted area of a painting photographed on white paper: the rows and columns
    that are mostly paint. Sparse splatter and brush tests near the edge don't count."""
    g = im.convert("L").resize((300, round(300 * im.height / im.width)))
    gw, gh = g.size
    px = g.load()
    paint = lambda x, y: px[x, y] < 225
    cols = [x for x in range(gw) if sum(paint(x, y) for y in range(gh)) > 0.5 * gh]
    rows = [y for y in range(gh) if sum(paint(x, y) for x in range(gw)) > 0.5 * gw]
    if not cols or not rows:
        return None
    k = im.width / gw
    return cols[0] * k, rows[0] * k, (cols[-1] + 1) * k, (rows[-1] + 1) * k


def square(path, painting=False):
    """Square crop: photos crop from the centre; a painting is centred on its painted
    area with an even white border, wherever it sits on the sheet."""
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    w, h = im.size
    box = painting and painted_box(im)
    if box:
        x0, y0, x1, y1 = box
        s = min(max(x1 - x0, y1 - y0) * 1.06, w, h)          # 3% border each side
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        left = min(max(cx - s / 2, 0), w - s)
        top = min(max(cy - s / 2, 0), h - s)
        return im.crop((round(left), round(top), round(left + s), round(top + s)))
    s = min(w, h)
    return im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))


def main():
    data = {k: json.loads((ROOT / f"data/{k}.json").read_text(encoding="utf-8"))
            for k in ("songs", "poems", "releases")}
    index = (ROOT / "index.html").read_text(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    thumbs, built, missing = {}, 0, []
    for li in re.finditer(r'<li class="[^"]*" data-type="(\w+)"[^>]*>(.*?)</li>', index, re.S):
        kind, body = li.groups()
        a = re.search(r'<span class="item-title"><a href="([^"]+)"', body)
        if not a or kind not in data:
            continue
        href = a.group(1)
        slug = href.rstrip("/").split("/")[-1].removesuffix(".html")
        entry = data[kind].get(slug, {})
        art = artwork(kind, entry)
        src = ROOT / art.lstrip("/") if art else None
        if not src or not src.exists():
            missing.append(href)
            continue
        name = f"{kind}-{slug}"
        d, c = OUT / f"{name}.png", OUT / f"{name}.jpg"
        if not d.exists() or not c.exists() or src.stat().st_mtime > d.stat().st_mtime:
            sq = square(src, painting="releaseArtwork" in entry)   # paintings on paper
            # dither at the size it is shown, so the 1-bit pattern stays crisp
            sq.convert("L").resize((DITHER_PX, DITHER_PX), Image.LANCZOS).convert("1").save(d, optimize=True)
            sq.resize((COLOUR_PX, COLOUR_PX), Image.LANCZOS).save(c, quality=72, optimize=True, progressive=True)
            built += 1
        # ?v= changes whenever a thumbnail is rebuilt: images are cached for 30 days
        v = int(d.stat().st_mtime)
        thumbs[href] = {"d": f"/images/thumbs/{d.name}?v={v}", "c": f"/images/thumbs/{c.name}?v={v}"}
    (ROOT / "data/thumbs.json").write_text(json.dumps(thumbs, indent=1) + "\n", encoding="utf-8")
    kb = sum(f.stat().st_size for f in OUT.glob("*.png")) // 1024
    print(f"thumbs: {len(thumbs)} entries ({built} rebuilt), dithered set {kb} KB; text tiles: {missing or 'none'}")


if __name__ == "__main__":
    main()
