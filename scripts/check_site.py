#!/usr/bin/env python3
"""Site hygiene checks, run by the pre-commit hook. Exits 1 if any fail.

  python3 scripts/check_site.py

1. Every tracked .json file parses.
2. Every tracked .js file, and every inline <script> in tracked .html pages, is valid JavaScript
   (node --check; skipped with a warning if node isn't installed).
3. Every file that data/songs.json, poems.json, releases.json and thumbs.json point at exists:
   images and other git files on disk, media (audio/, videos/, release zips and mp4s, PDFs) in
   media-manifest.json. Unreleased songs are skipped: their audio is kept off the server on purpose.
4. No image in images/ (outside images/thumbs/) is unused: each must be named in some tracked
   text file. Unreleased artwork waits in album-staging/ (ignored, blocked) until release day.
5. A newly added image is no bigger than IMAGE_BUDGET: artwork is most of a page's weight.
"""
import datetime, json, os, re, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
IMAGE_BUDGET = 300_000
MEDIA = re.compile(r'^(audio/|videos/|releases/.*\.(zip|mp4)$|downloads/.*\.pdf$)')
FILE = re.compile(r'\.(jpe?g|png|gif|webp|svg|mp3|wav|mp4|zip|pdf|m4a)$', re.I)
TEXT = re.compile(r'\.(html|js|css|json|xml|md|py|sh|txt|htaccess|php)$|(^|/)\.htaccess$')

errors, warnings = [], []
tracked = subprocess.run(['git', 'ls-files', '-z'], capture_output=True, text=True, check=True).stdout.split('\0')
tracked = [f for f in tracked if f and os.path.exists(f)]


def released(song):
    live = str(song.get('liveFrom') or song.get('date') or '')
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    return bool(re.fullmatch(r'\d{4}-\d{2}-\d{2}', live)) and live <= today


# 1. JSON
data = {}
for f in tracked:
    if f.endswith('.json'):
        try:
            data[f] = json.load(open(f, encoding='utf-8'))
        except ValueError as e:
            errors.append(f"{f}: not valid JSON ({e})")

# 2. JavaScript
node = subprocess.run(['which', 'node'], capture_output=True, text=True).stdout.strip()
if not node:
    warnings.append("node isn't installed: JavaScript not checked")
else:
    def node_check(code, label, module=False):
        with tempfile.NamedTemporaryFile('w', suffix='.mjs' if module else '.js', delete=False) as t:
            t.write(code)
        r = subprocess.run([node, '--check', t.name], capture_output=True, text=True)
        os.unlink(t.name)
        if r.returncode:
            msg = next((l for l in r.stderr.splitlines() if 'Error' in l), r.stderr.strip()[:200])
            line = re.search(r':(\d+)\n', r.stderr)
            errors.append(f"{label}{' line ' + line.group(1) if line else ''}: {msg}")

    for f in tracked:
        if f.endswith('.js') and '/node_modules/' not in f:
            node_check(open(f, encoding='utf-8').read(), f, module='import ' in open(f, encoding='utf-8').read())
        elif f.endswith('.html'):
            html = open(f, encoding='utf-8').read()
            for m in re.finditer(r'<script(?P<attrs>[^>]*)>(?P<code>.*?)</script>', html, re.S | re.I):
                attrs, code = m.group('attrs'), m.group('code')
                if 'src=' in attrs or not code.strip():
                    continue
                kind = re.search(r'type="([^"]*)"', attrs)
                if kind and kind.group(1) not in ('module', 'text/javascript'):
                    continue   # JSON-LD and other data blocks
                # pad with newlines so node's line numbers match the page
                pad = '\n' * html.count('\n', 0, m.start('code'))
                node_check(pad + code, f, module=bool(kind and kind.group(1) == 'module'))

# 3. Files the data points at
# the manifest as it will be committed (the index), not the working copy, which may hold unstaged work
staged = subprocess.run(['git', 'show', ':media-manifest.json'], capture_output=True, text=True)
manifest = json.loads(staged.stdout)['files'] if staged.returncode == 0 else data.get('media-manifest.json', {}).get('files', {})


def refs(x, key=''):
    if isinstance(x, dict):
        for k, v in x.items():
            yield from refs(v, k)
    elif isinstance(x, list):
        for v in x:
            yield from refs(v, key)
    elif isinstance(x, str):
        path = x.split('?')[0].split('#')[0]
        if not FILE.search(path) or path.startswith(('http:', 'https:', 'data:')):
            return
        if path.startswith('../'):
            yield path[3:]
        elif path.startswith('/'):
            yield path[1:]
        elif key == 'artwork':
            yield f'images/{path}'
        elif key == 'audio':
            yield f'audio/{path}'


def check_refs(label, obj):
    for p in refs(obj):
        if MEDIA.match(p):
            if p not in manifest:
                errors.append(f"{label}: {p} isn't in media-manifest.json (send it with scripts/sync_media.sh)")
        elif not os.path.exists(p):
            errors.append(f"{label}: {p} doesn't exist")


for slug, s in data.get('data/songs.json', {}).items():
    if s.get('demo'):
        continue
    if released(s):
        check_refs(f"songs.json {slug}", s)
    elif s.get('artwork') and not os.path.exists(f"images/{s['artwork']}") and not os.path.exists(f"album-staging/artwork/{s['artwork']}"):
        warnings.append(f"songs.json {slug}: unreleased artwork images/{s['artwork']} isn't in images/ or album-staging/artwork/")
for name in ('data/poems.json', 'data/releases.json'):
    for slug, entry in data.get(name, {}).items():
        check_refs(f"{Path(name).name} {slug}", entry)
check_refs('thumbs.json', data.get('data/thumbs.json', {}))

# 4. Unused images
corpus = []
for f in tracked:
    if TEXT.search(f) and not f.startswith('images/'):
        try:
            corpus.append(open(f, encoding='utf-8').read())
        except UnicodeDecodeError:
            pass
corpus = '\n'.join(corpus)
for f in tracked:
    if f.startswith('images/') and not f.startswith('images/thumbs/') and FILE.search(f):
        if os.path.basename(f) not in corpus:
            errors.append(f"{f} isn't used anywhere: remove it (unreleased artwork waits in album-staging/artwork/)")

# 5. Image budget, for images being added in this commit
added = subprocess.run(['git', 'diff', '--cached', '--name-only', '--diff-filter=A'],
                       capture_output=True, text=True).stdout.split()
for f in added:
    if f.startswith('images/') and FILE.search(f) and os.path.exists(f) and os.path.getsize(f) > IMAGE_BUDGET:
        errors.append(f"{f} is {os.path.getsize(f) // 1000} KB; images must be under {IMAGE_BUDGET // 1000} KB "
                      "(1200px wide at most, JPEG quality ~82)")

for w in warnings:
    print(f"check_site: warning: {w}")
if errors:
    print("check_site: the commit was stopped:")
    for e in errors:
        print(f"  {e}")
    sys.exit(1)
print(f"check_site: ok ({len(tracked)} files)")
