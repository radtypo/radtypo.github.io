#!/usr/bin/env python3
"""Write sitemap.xml for search engines (stdlib only).

Lists every page that index.html or sitemap.html links to, so it follows the
same rule as the site: unreleased songs aren't linked, so they aren't listed.
<lastmod> comes from the song/poem/release date when it is a full YYYY-MM-DD.

Run from anywhere after adding content:  python3 scripts/build_sitemap.py
"""
import json
import re
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://radtypo.com"
SOURCES = ["index.html", "sitemap.html"]
# top-level pages worth listing even if the homepage doesn't link them
EXTRA = ["/", "/radio.html", "/sitemap.html", "/infrastructure.html", "/telemetry.html", "/releases.html"]
FULL_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


dates = {}
for folder, data in (("songs", load("songs.json")), ("poems", load("poems.json")), ("releases", load("releases.json"))):
    for slug, item in data.items():
        d = str(item.get("date") or "")
        if FULL_DATE.match(d):
            dates[f"/{folder}/{slug}.html"] = d

paths = list(EXTRA)
for src in SOURCES:
    html = (ROOT / src).read_text(encoding="utf-8")
    for href in re.findall(r'href="(/[^"#?]*)"', html):
        if href.endswith(".html") or href == "/":
            paths.append(href)

seen, urls = set(), []
for p in paths:
    p = "/" if p == "/index.html" else p
    if p in seen:
        continue
    seen.add(p)
    # keep only pages that exist (template-rendered songs/poems/releases always do)
    if p == "/" or (ROOT / p.lstrip("/")).is_file() or p.split("/")[1] in ("songs", "poems", "releases"):
        urls.append(p)

lines = ['<?xml version="1.0" encoding="UTF-8"?>',
         '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for p in urls:
    lastmod = f"<lastmod>{dates[p]}</lastmod>" if p in dates else ""
    lines.append(f"  <url><loc>{escape(BASE + p)}</loc>{lastmod}</url>")
lines.append("</urlset>")
(ROOT / "sitemap.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"sitemap.xml: {len(urls)} urls")
