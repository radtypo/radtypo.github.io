#!/usr/bin/env python3
"""Static pages for every song, poem and release, built from the three templates.

  python3 scripts/build_pages.py           write songs/<slug>.html, poems/<slug>.html, releases/<slug>.html
  python3 scripts/build_pages.py --check   exit 1 if any page is missing, stale or orphaned (pre-commit hook)

Each page is its template with the <head> filled in: title, description, artwork and URL, plus a
preload for the first image the page shows, so the browser fetches it alongside the script
instead of waiting for the script to read data/*.json and find it (the artwork is most of a
page's bytes).
Link previews (iMessage, WhatsApp, Slack, social) and search engines read the head without
running JavaScript, so without these every shared link showed "loading... - rad.typo".
The page body is untouched: the template's script still reads the slug from the URL and
renders everything, exactly as before.

Edit the templates, never the generated files, then rerun (build_sitemap.py runs this too).
.htaccess no longer rewrites unknown slugs to the templates, so a URL with no page here is a
real 404. Demo songs get no page (they look like songs that don't exist, as before).
Unreleased songs get a page with only their title and "out soon": no artwork in the preview.
On release day the template's script shows the song as usual; the next build adds its artwork.
"""
import datetime
import json
import re
import sys
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://radtypo.com"
CARD = f"{BASE}/images/og-card.png?v=2"
KINDS = {"songs": "song-template.html", "poems": "poems-template.html", "releases": "release-template.html"}


def first_line(text):
    line = re.sub(r"<[^>]*>", "", (text or "").split("\n")[0])
    return re.sub(r"[.,\-–—;:!?\s]+$", "", line)


def released(song):
    """Same test as the template: a full YYYY-MM-DD on or before today (UTC), or liveFrom."""
    live = str(song.get("liveFrom") or song.get("date") or "")
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", live)) and live <= today


def song_first_image(s):
    """What a song page shows first: its artwork, unless its carousel opens with something else."""
    slides = s.get("carousel") or []
    if any(c.get("type") == "artwork" for c in slides) and slides[0]["type"] != "artwork":
        return slides[0].get("poster") or slides[0].get("src")
    return f"/images/{s['artwork']}" if s.get("artwork") else None


# ── each kind's head, mirroring what its template's script sets ───────────
def song_head(slug, s):
    if not released(s):
        return dict(title=f"{s['title']} — rad.typo", og_title=s["title"],
                    description=f"{s['title']} — out soon. rad.typo.", og_description="out soon", image=CARD)
    line = "no means no" if slug == "rad-typo" else first_line(s.get("lyrics"))
    year = str(s.get("date", ""))[:4]
    track = (s.get("details") or {}).get("track") or {}
    key = re.sub(r"\s*\(.*$", "", track.get("key") or "")
    bpm = track.get("bpm") or ""
    desc = f"{line}. {key} — {bpm}bpm. rad.typo, {year}." if key and bpm else f"{line}. rad.typo, {year}."
    return dict(title=f"{s['title']} — rad.typo", og_title=s["title"], description=desc,
                image=f"{BASE}/images/{s['artwork']}" if s.get("artwork") else CARD,
                preload=song_first_image(s))


def poem_head(slug, p):
    desc = f"{first_line(p.get('text'))}. a poem by rad.typo. {str(p.get('date', ''))[:4]}."
    return dict(title=f"{p['title']} — rad.typo", og_title=p["title"], description=desc,
                image=f"{BASE}/images/{p['artwork']}" if p.get("artwork") else CARD,
                preload=f"/images/{p['artwork']}" if p.get("artwork") else None)


def release_desc(r):
    f = r.get("format") or {}
    if r.get("type") == "page":
        return r.get("oneLiner") or f"{f.get('type') or 'page'} · {f.get('date') or r.get('date')}"
    if r.get("type") == "painting":
        medium = f.get("type") or "painting"
        dims = (r.get("specs") or {}).get("imageArea")
        return f"original {medium}. {dims}. one of one." if dims else f"original {medium}. one of one."
    parts = []
    if r.get("format"):
        parts.append(f"{f.get('size') or ''} {f.get('type') or ''}".strip() + " from derry")
    if r.get("trackCount") is not None:
        parts.append(f"{r['trackCount']} songs")
    elif f.get("content"):
        parts.append(f["content"])
    st = r.get("stock") or {}
    if st.get("remaining") is not None and st.get("total") is not None:
        parts.append(f"{st['remaining']} of {st['total']} copies remaining")
    return ". ".join(parts) + "."


def release_head(slug, r):
    img = r.get("releaseArtwork")
    if not img:
        first = next((c for c in r.get("carousel") or [] if c.get("type") == "image"), None)
        img = first["src"] if first else r.get("artwork")
    t = r.get("type")
    # what the template shows first: a painting's artwork, otherwise the carousel's first slide
    if t == "painting":
        shown = r.get("releaseArtwork")
    else:
        slide = (r.get("carousel") or [{}])[0]
        shown = slide.get("src") if slide.get("type") == "image" or (t == "page" and slide.get("src")) else None
    return dict(preload=shown, title=f"{r['title']} — rad.typo", og_title=f"{r['title']} — rad.typo",
                description=release_desc(r), image=f"{BASE}{img}" if img else CARD,
                og_type="music.album" if t == "vinyl" else "product" if t == "painting" else "website")


HEAD = {"songs": song_head, "poems": poem_head, "releases": release_head}


def page(kind, template, slug, h):
    url = f"{BASE}/{kind}/{slug}.html"
    a = lambda v: escape(v, quote=True)
    desc = h["description"]
    og_desc = h.get("og_description", desc)
    swaps = [
        (r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{a(desc)}">'),
        (r'<title id="page-title">[^<]*</title>', f'<title id="page-title">{escape(h["title"], quote=False)}</title>'),
        (r'<meta property="og:title" content="[^"]*">', f'<meta property="og:title" content="{a(h["og_title"])}">'),
        (r'<meta property="og:description" content="[^"]*">', f'<meta property="og:description" content="{a(og_desc)}">'),
        (r'<meta property="og:image" content="[^"]*">', f'<meta property="og:image" content="{a(h["image"])}">'),
        (r'<meta property="og:url" content="[^"]*">', f'<meta property="og:url" content="{a(url)}">'),
        (r'<link rel="canonical" href="[^"]*">', f'<link rel="canonical" href="{a(url)}">'),
        (r'(<meta property="og:site_name" content="rad.typo">)',
         r'\1' + '\n    <meta name="twitter:card" content="summary_large_image">'),
        (r"<head>", f"<head>\n    <!-- generated from {template} by scripts/build_pages.py: edit the template, not this file -->"),
    ]
    if h.get("preload"):
        font = r'(<link rel="preload" href="/fonts/ibm-plex-mono-latin-400-normal\.woff2"[^>]*>)'
        swaps.append((font, r'\1' + f'\n    <link rel="preload" href="{a(h["preload"])}" as="image" fetchpriority="high">'))
    if h.get("og_type"):
        swaps.append((r'<meta property="og:type" content="[^"]*">', f'<meta property="og:type" content="{h["og_type"]}">'))
    out = template_text[template]
    for pat, rep in swaps:
        out, n = re.subn(pat, lambda m, rep=rep: m.expand(rep) if "\\1" in rep else rep, out, count=1)
        if n != 1:
            sys.exit(f"build_pages: {template} has no {pat!r}")
    return out


template_text = {}


def build():
    """{path: html} for every page that should exist."""
    want = {}
    for kind, template in KINDS.items():
        template_text[template] = (ROOT / template).read_text(encoding="utf-8")
        data = json.loads((ROOT / f"data/{kind}.json").read_text(encoding="utf-8"))
        for slug, entry in data.items():
            if kind == "songs" and entry.get("demo"):
                continue
            want[ROOT / kind / f"{slug}.html"] = page(kind, template, slug, HEAD[kind](slug, entry))
    return want


def main(argv):
    want = build()
    have = {p for kind in KINDS for p in (ROOT / kind).glob("*.html")}
    stale = [p for p, html in want.items() if not p.exists() or p.read_text(encoding="utf-8") != html]
    orphans = sorted(have - set(want))
    rel = lambda p: str(p.relative_to(ROOT))
    if argv[:1] == ["--check"]:
        if stale or orphans:
            print("Song/poem/release pages are out of date with the templates or data/*.json:")
            for p in stale + orphans:
                print("  " + rel(p))
            print("Rebuild them:  python3 scripts/build_pages.py   (then git add songs poems releases)")
            return 1
        return 0
    for p in stale:
        p.parent.mkdir(exist_ok=True)
        p.write_text(want[p], encoding="utf-8")
    for p in orphans:
        p.unlink()
    print(f"pages: {len(want)} ({len(stale)} written, {len(orphans)} removed)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
