#!/usr/bin/env python3
"""Compact show data for machines/fugazi/ (the set builder).

  python3 scripts/build_fugazi.py [path/to/fugazi-shows.json]

Reads the full show file (default ~/fugazi-project/data/fugazi-shows.json, 2.3 MB: setlists from
Alex Mitrani's Repeatr dataset) and writes machines/fugazi/shows.json (~140 KB, ~40 KB gzipped):

  {"songs": [name, ...],                       sorted A–Z; setlists refer to songs by index
   "shows": [[date, venue, city, country, slug, quality, recorded, [song index, ...]], ...]}

quality: 4 excellent, 3 very good, 2 good, 1 unrated, 0 poor (how the builder breaks ties).
slug: the show's page on Dischord's Fugazi Live Series, dischord.com/fugazi_live_series/<slug>.
Rerun only if the source data changes.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "fugazi-project/data/fugazi-shows.json"
OUT = ROOT / "machines/fugazi/shows.json"
QUALITY = {"excellent": 4, "very good": 3, "good": 2, None: 1, "poor": 0}

shows = sorted(json.loads(SRC.read_text(encoding="utf-8")), key=lambda s: s["date"])
songs = sorted({p["song"] for s in shows for p in s.get("setlist") or []})
index = {name: i for i, name in enumerate(songs)}
rows = [[s["date"], s.get("venue") or "", s.get("city") or "", s.get("country") or "", s["fls_slug"],
         QUALITY.get(s.get("sound_quality"), 1), 1 if s.get("recorded") else 0,
         [index[p["song"]] for p in s.get("setlist") or []]]
        for s in shows]
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({"songs": songs, "shows": rows}, ensure_ascii=False, separators=(",", ":")) + "\n",
               encoding="utf-8")
print(f"{OUT.relative_to(ROOT)}: {len(rows)} shows, {len(songs)} songs, {OUT.stat().st_size // 1024} KB")
