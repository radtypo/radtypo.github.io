#!/usr/bin/env python3
"""The homepage list and sitemap.html, generated from data/songs.json, poems.json and releases.json.

  python3 scripts/build_lists.py           rewrite the generated parts of index.html and sitemap.html
  python3 scripts/build_lists.py --check   exit 1 if either is out of date (pre-commit hook)

Generated: index.html's <ul id="items-list">, and sitemap.html's tree (songs/, poems/, releases/),
chronological list and stats line. Everything else in both pages is hand-written as before.

What's listed:
- songs: released (full YYYY-MM-DD on or before today, or liveFrom), never demos. A song with a full
  future date is written as a hidden "pending" homepage row that the page's script reveals on the
  day (it stays out of the sitemap until a rebuild). Year-only dates (unreleased) are left out.
- poems: every poem, by the same date rule.
- releases: "visible": true. The date shown is "listed" if set (a painting's date is the year it
  was painted; "listed" is when it went on the site), else "date". A page-type release links to
  its "link" when that's a path on this site, otherwise to its release page.
Order: newest first; on the same date releases come before songs, songs before poems.
"""
import datetime, json, re, sys
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TODAY = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
RANK = {'releases': 0, 'songs': 1, 'poems': 2}
LABEL = {'releases': 'release', 'songs': 'song', 'poems': 'poem'}
FULL = re.compile(r'\d{4}-\d{2}-\d{2}')


def load(name):
    return json.loads((ROOT / 'data' / name).read_text(encoding='utf-8'))


def entries():
    out = []
    for slug, s in load('songs.json').items():
        live = str(s.get('liveFrom') or s.get('date') or '')
        if s.get('demo') or not FULL.fullmatch(live):
            continue
        out.append(dict(kind='songs', slug=slug, title=s['title'], date=s['date'],
                        href=f'/songs/{slug}.html', pending=live > TODAY))
    for slug, p in load('poems.json').items():
        date = str(p.get('date') or '')
        if not FULL.fullmatch(date):
            continue
        out.append(dict(kind='poems', slug=slug, title=p['title'], date=date,
                        href=f'/poems/{slug}.html', pending=date > TODAY))
    for slug, r in load('releases.json').items():
        if not r.get('visible'):
            continue
        date = str(r.get('listed') or r.get('date') or '')
        if not FULL.fullmatch(date):
            sys.exit(f"build_lists: release '{slug}' needs a full \"listed\" date (YYYY-MM-DD) for the homepage")
        # a page on this site (the fugazi builder, the 404 essay) is linked directly; one given as a full
        # address (phonetic rhythms, life without buildings) goes through its release page
        link = r.get('link') or ''
        href = link if r.get('type') == 'page' and link.startswith('/') else f'/releases/{slug}.html'
        out.append(dict(kind='releases', record=r.get('type') == 'vinyl', slug=slug, title=r['title'], date=date, href=href,
                        pending=date > TODAY, binary=r.get('binary', ''), details=release_details(slug, r)))
    out.sort(key=lambda e: (e['date'], -RANK[e['kind']]), reverse=True)
    return out


def release_details(slug, r):
    """the grey line under a release on the homepage"""
    f = r.get('format') or {}
    stock = r.get('stock') or {}
    span = ''
    if stock.get('remaining') is not None and stock.get('total') is not None:
        text = 'sold out' if stock['remaining'] == 0 else f"{stock['remaining']} of {stock['total']}"
        span = f'<span data-stock="{slug}">{text}</span>'
    if r.get('type') == 'page':
        parts = [f.get('type')] + ([f['date']] if f.get('date') and not re.fullmatch(r'\d{4}', f['date']) else [])
        return ' · '.join(escape(p, quote=False) for p in parts if p)
    parts = [f.get('size'), f.get('type'), f.get('content')] if r.get('type') == 'vinyl' else [f.get('type')]
    parts = [escape(p, quote=False) for p in parts if p] + ([span] if span else [])
    return ' • '.join(parts)


def home_list(items):
    rows = []
    for e in items:
        t = escape(e['title'], quote=False)
        if e['kind'] == 'releases':
            date_span = f'<span class="item-date item-binary">{e["binary"]}</span>'
        else:
            date_span = f'<span class="item-date">{e["date"]}</span>'
        cls = 'item record' if e.get('record') else 'item'   # vinyl: what the homepage's "records" filter shows
        if e['pending']:
            head = (f'<li class="{cls}" data-type="{e["kind"]}" data-date="{e["date"]}" data-pending="true" '
                    f'data-href="{escape(e["href"])}" style="display: none">')
            title = f'<span class="item-title">{t}</span>'
        else:
            head = f'<li class="{cls}" data-type="{e["kind"]}" data-date="{e["date"]}">'
            title = f'<span class="item-title"><a href="{escape(e["href"])}">{t}</a></span>'
        row = [head, '    <div class="item-info">', f'        {date_span}', f'        {title}', '    </div>']
        if e.get('details'):
            row.append(f'    <div class="album-details">{e["details"]}</div>')
        row.append('</li>')
        rows.append('\n'.join(row))
    return '\n\n'.join(rows)


def tree(items):
    lines = []
    groups = [('songs', 'songs/'), ('poems', 'poems/'), ('releases', 'releases/')]
    for gi, (kind, name) in enumerate(groups):
        last_group = gi == len(groups) - 1
        lines.append(('└── ' if last_group else '├── ') + name)
        members = sorted((e for e in items if e['kind'] == kind), key=lambda e: e['title'].lower())
        for i, e in enumerate(members):
            stem = '    ' if last_group else '│   '
            branch = '└── ' if i == len(members) - 1 else '├── '
            lines.append(f'{stem}{branch}<a href="{escape(e["href"])}">{escape(e["title"], quote=False)}</a>')
    return '\n'.join(lines)


def chrono(items):
    return '\n'.join(f'<div class="chrono-item"><span class="date">{e["date"]}</span> '
                     f'<span class="type">[{LABEL[e["kind"]]}]</span> '
                     f'<a href="{escape(e["href"])}">{escape(e["title"], quote=False)}</a></div>' for e in items)


def swap(text, pattern, new, what):
    out, n = re.subn(pattern, lambda m: m.group(1) + new + m.group(2), text, count=1, flags=re.S)
    if n != 1:
        sys.exit(f"build_lists: can't find {what}")
    return out


NOTE = '<!-- generated from data/*.json by scripts/build_lists.py: edit the data, not this list -->'


def build():
    items = entries()
    live = [e for e in items if not e['pending']]
    index = (ROOT / 'index.html').read_text(encoding='utf-8')
    index = swap(index, r'(<ul class="item-list" id="items-list">\n).*?(\n\n        </ul>)',
                 f'{NOTE}\n\n' + home_list(items), "index.html's items-list")
    site = (ROOT / 'sitemap.html').read_text(encoding='utf-8')
    site = swap(site, r'(\n)├── songs/\n.*?(\n        </div>\n    </div>\n\n    <div id="chrono")',
                tree(live), "sitemap.html's tree (from '├── songs/')")
    site = swap(site, r'(<div id="chrono" class="view">\n).*?(\n    </div>\n\n    <div class="stats">)',
                chrono(live), "sitemap.html's chronological list")
    count = {k: sum(e['kind'] == k for e in live) for k in RANK}
    newest = live[0]['date'] if live else TODAY
    site = swap(site, r'(<div class="stats">\n        ).*?(\n    </div>)',
                f"songs: {count['songs']} | poems: {count['poems']} | releases: {count['releases']} | generated: {newest}",
                "sitemap.html's stats line")
    return {ROOT / 'index.html': index, ROOT / 'sitemap.html': site}


def main(argv):
    want = build()
    stale = [p for p, text in want.items() if p.read_text(encoding='utf-8') != text]
    if argv[:1] == ['--check']:
        if stale:
            print('The homepage list or sitemap is out of date with data/*.json:')
            for p in stale:
                print(f'  {p.name}')
            print('Rebuild them:  python3 scripts/build_lists.py   (then git add index.html sitemap.html)')
            return 1
        return 0
    for p in stale:
        p.write_text(want[p], encoding='utf-8')
    print(f"lists: {', '.join(p.name for p in stale) or 'already up to date'}")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
