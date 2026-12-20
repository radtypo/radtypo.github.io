#!/usr/bin/env python3
"""Write sitemap.xml for search engines and feed.xml for feed readers (stdlib only).

Lists every page that index.html or sitemap.html links to, so it follows the
same rule as the site: unreleased songs aren't linked, so they aren't listed.
<lastmod> comes from the song/poem/release date when it is a full YYYY-MM-DD.

rss.html (the page the footer links) gets the newest 12 of them as a list.

feed.xml (RSS 2.0) lists the homepage entries in homepage order, newest first:
songs, poems and releases with a full date on or before today. Entries marked
"upcoming" or dated in the future are left out until the script is run again.

Run from anywhere after adding content:  python3 scripts/build_sitemap.py
(it runs scripts/build_lists.py first and scripts/build_pages.py last)
"""
import json
import re
from datetime import date, datetime, timezone
from email.utils import format_datetime
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://radtypo.com"
SOURCES = ["index.html", "sitemap.html"]
# top-level pages worth listing even if the homepage doesn't link them
EXTRA = ["/", "/radio.html", "/sitemap.html", "/infrastructure.html", "/telemetry.html", "/releases.html", "/rss.html"]
PRIVATE = ("/album-club/",)   # behind a password (linked from the footer): never in the sitemap
FULL_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# the homepage list and sitemap.html's lists are generated from data/*.json: refresh them first,
# since everything below reads their links
import subprocess as _sp, sys as _sys
_sp.run([_sys.executable, str(ROOT / "scripts" / "build_lists.py")], check=True)


def load(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


dates = {}
for folder, data in (("songs", load("songs.json")), ("poems", load("poems.json")), ("releases", load("releases.json"))):
    for slug, item in data.items():
        d = str(item.get("date") or "")
        if FULL_DATE.match(d):
            dates[f"/{folder}/{slug}.html"] = d
            if item.get("link"):                     # a release whose page lives elsewhere
                dates[item["link"]] = d

paths = list(EXTRA)
for src in SOURCES:
    html = (ROOT / src).read_text(encoding="utf-8")
    for href in re.findall(r'href="(/[^"#?]*)"', html):
        if href.endswith((".html", "/")):          # pages, and folder pages like /machines/fugazi/
            paths.append(href)

seen, urls = set(), []
for p in paths:
    p = "/" if p == "/index.html" else p
    if p in seen or p.startswith(PRIVATE):
        continue
    seen.add(p)
    # keep only pages that exist (template-rendered songs/poems/releases always do)
    f = ROOT / p.lstrip("/")
    if p == "/" or f.is_file() or (f / "index.html").is_file() or p.split("/")[1] in ("songs", "poems", "releases"):
        urls.append(p)

lines = ['<?xml version="1.0" encoding="UTF-8"?>',
         '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for p in urls:
    lastmod = f"<lastmod>{dates[p]}</lastmod>" if p in dates else ""
    lines.append(f"  <url><loc>{escape(BASE + p)}</loc>{lastmod}</url>")
lines.append("</urlset>")
(ROOT / "sitemap.xml").write_text("\n".join(lines) + "\n", encoding="utf-8")
print(f"sitemap.xml: {len(urls)} urls")


# ── feed.xml ─────────────────────────────────────────────────────────────
KIND = {"songs": "song", "poems": "poem", "releases": "release", "essays": "essay"}
index = (ROOT / "index.html").read_text(encoding="utf-8")
import sys
sys.path.insert(0, str(ROOT / "scripts"))
import build_pages   # first_line(): the same opening line the song/poem pages quote

FEED_DATA = {k: json.loads((ROOT / f"data/{k}.json").read_text(encoding="utf-8")) for k in ("songs", "poems")}
today = date.today().isoformat()
items = []
rows = []   # the same entries as html, for rss.html's "latest" list
for li in re.finditer(r'<li class="([^"]*)" data-type="(\w+)" data-date="([^"]*)">(.*?)</li>', index, re.S):
    classes, kind, d, body = li.groups()
    if "upcoming" in classes or not FULL_DATE.match(d) or d > today:
        continue
    a = re.search(r'<span class="item-title"><a href="([^"]+)">(.*?)</a>', body, re.S)
    if not a:
        continue
    href, title = a.group(1), re.sub(r"<[^>]+>", "", a.group(2)).strip()
    details = re.search(r'<div class="album-details">(.*?)</div>', body, re.S)
    summary = KIND.get(kind, kind)
    if details:
        text = re.sub(r'\s*•?\s*<span data-stock[^>]*>.*?</span>', "", details.group(1))  # stock goes stale in readers
        summary += " · " + re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", text)).strip()
    # feed readers show the description as the entry's snippet: songs and poems open with their
    # first line (as their pages' link previews do); rss.html's list keeps the short summary
    feed_desc = summary
    slug = href.rstrip("/").split("/")[-1].removesuffix(".html")
    entry = FEED_DATA.get(kind, {}).get(slug)
    if entry and kind in ("songs", "poems"):
        line = build_pages.first_line(entry.get("lyrics") or entry.get("text"))
        if kind == "songs" and slug == "rad-typo":
            line = "no means no"
        if line:
            feed_desc = f"{summary} · {line}"
    when = format_datetime(datetime.fromisoformat(d).replace(hour=12, tzinfo=timezone.utc))
    link = escape(BASE + href)
    items.append(f"    <item><title>{escape(title)}</title><link>{link}</link><guid>{link}</guid>"
                 f"<pubDate>{when}</pubDate><category>{KIND.get(kind, kind)}</category>"
                 f"<description>{escape(feed_desc)}</description></item>")
    rows.append(f'            <li class="item"><div class="item-info"><span class="item-date">{d}</span>'
                f'<span class="item-title"><a href="{escape(href)}">{escape(title)}</a></span></div>'
                f'<div class="album-details">{escape(summary)}</div></li>')

newest = items and re.search(r"<pubDate>(.*?)</pubDate>", items[0]).group(1)
feed = ['<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        "    <title>rad.typo</title>",
        f"    <link>{BASE}/</link>",
        "    <description>songs, poems and releases from derry, served by a solar-powered raspberry pi</description>",
        "    <language>en-gb</language>",
        f'    <atom:link href="{BASE}/feed.xml" rel="self" type="application/rss+xml"/>',
        f"    <lastBuildDate>{newest}</lastBuildDate>" if newest else "",
        *items,
        "  </channel>",
        "</rss>"]
(ROOT / "feed.xml").write_text("\n".join(l for l in feed if l) + "\n", encoding="utf-8")
print(f"feed.xml: {len(items)} items")

# rss.html: the page the footer's rss link opens (browsers show feed.xml as raw code)
rss = (ROOT / "rss.html").read_text(encoding="utf-8")
rss = re.sub(r"(<!-- feed:start[^>]*-->\n).*?(<!-- feed:end -->)",
             lambda m: m.group(1) + "".join(r + "\n" for r in rows[:12]) + m.group(2), rss, flags=re.S)
(ROOT / "rss.html").write_text(rss, encoding="utf-8")
print(f"rss.html: latest {min(len(rows), 12)}")

# the song/poem/release pages carry the same data in their <head>: rebuild them too
import subprocess
import sys
subprocess.run([sys.executable, str(ROOT / "scripts" / "build_pages.py")], check=True)
