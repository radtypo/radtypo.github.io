#!/usr/bin/env python3
"""Render pages in headless Chrome and check they really show their content. Exits 1 if any don't.

  python3 scripts/check_render.py          a sample: the main pages plus one song, poem and release
  python3 scripts/check_render.py --all    every page (about a minute)
  python3 scripts/check_render.py PATH...  just these, e.g. /songs/muriel.html

Pages are rendered from the working copy through a local server, the way a visitor's browser would,
then the rendered page is checked: a song shows its title, lyrics and (when it has them) its versions
list; a poem its title and text; a release its title; the homepage its full list; rad.io its queue;
and no page may throw a JavaScript error. The pre-commit hook runs the sample when a template,
script, stylesheet or data file changes. Needs Google Chrome; skipped with a warning without it.
"""
import functools, http.server, json, os, re, socket, subprocess, sys, tempfile, threading
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
WORKERS = 4
# requests that fail locally because the files only exist on the Pi (stats, telemetry, commits)
PI_ONLY = re.compile(r'/api/stats\.json|/data/telemetry\.json|/data/commits\.json|favicon')


def load(name):
    try:
        return json.loads((ROOT / 'data' / name).read_text(encoding='utf-8'))
    except ValueError as e:
        print(f'check_render: data/{name} is not valid JSON ({e}), so no page using it can render')
        sys.exit(1)


def released(s):
    live = str(s.get('liveFrom') or s.get('date') or '')
    import datetime
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    return bool(re.fullmatch(r'\d{4}-\d{2}-\d{2}', live)) and live <= today


def text(dom):
    dom = re.sub(r'<(script|style)\b.*?</\1>', ' ', dom, flags=re.S | re.I)
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', dom))).lower()


def versions_rows(dom):
    i = dom.find('class="versions-list"')
    return len(re.findall(r'<li\b', dom[i:dom.find('</ul>', i)])) if i >= 0 else 0


def first_words(s, n=4):
    return ' '.join(re.sub(r'<[^>]+>', ' ', s or '').lower().split()[:n])


def expectations():
    """{path: [(description, check(dom, txt) -> bool)]}"""
    exp = {}
    songs, poems, releases = load('songs.json'), load('poems.json'), load('releases.json')
    for slug, s in songs.items():
        if s.get('demo'):
            continue
        t = s['title'].lower()
        if not released(s):
            exp[f'/songs/{slug}.html'] = [('say out soon', lambda d, x: 'out soon' in x)]
            continue
        checks = [(f'show its title "{t}"', lambda d, x, t=t: t in x)]
        if s.get('lyrics'):
            w = first_words(s['lyrics'])
            checks.append((f'show its lyrics ("{w}…")', lambda d, x, w=w: w in x))
        if s.get('versions'):
            n = len(s['versions']['items'])
            checks.append((f'list its {n} versions', lambda d, x, n=n: versions_rows(d) >= n))
        exp[f'/songs/{slug}.html'] = checks
    for slug, p in poems.items():
        t, w = p['title'].lower(), first_words(p.get('text'))
        exp[f'/poems/{slug}.html'] = [(f'show its title "{t}"', lambda d, x, t=t: t in x),
                                      (f'show its text ("{w}…")', lambda d, x, w=w: w in x)]
    for slug, r in releases.items():
        t = r['title'].lower()
        exp[f'/releases/{slug}.html'] = [(f'show its title "{t}"', lambda d, x, t=t: t in x)]
    listed = len(re.findall(r'<li class="item"', (ROOT / 'index.html').read_text(encoding='utf-8')))
    exp['/'] = [(f'show the list ({listed} entries)', lambda d, x: d.count('<li class="item"') >= listed)]
    live = sum(1 for s in songs.values() if not s.get('demo') and released(s))
    exp['/radio.html'] = [(f'queue the {live} released songs',
                           lambda d, x: len(re.findall(r'class="item q( now)?"', d)) >= live)]
    for page in ('/sitemap.html', '/infrastructure.html', '/telemetry.html', '/rss.html', '/styleguide.html'):
        exp[page] = []
    return exp


SAMPLE = ['/', '/radio.html', '/sitemap.html', '/telemetry.html', '/infrastructure.html']


def sample(exp):
    pick = []
    for prefix in ('/songs/', '/poems/', '/releases/'):
        # the richest of each kind: most checks first (a released song with versions, say)
        cands = sorted((p for p in exp if p.startswith(prefix)), key=lambda p: -len(exp[p]))
        pick += cands[:1]
    return SAMPLE + pick


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        pass   # Chrome cancels audio downloads mid-file: not a problem with the page


def serve():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    httpd = Server(('127.0.0.1', port), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def render(port, path):
    with tempfile.TemporaryDirectory() as profile:
        r = subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                            '--mute-audio', f'--user-data-dir={profile}', '--virtual-time-budget=6000',
                            '--enable-logging=stderr', '--v=0', '--dump-dom', f'http://127.0.0.1:{port}{path}'],
                           capture_output=True, text=True, timeout=60)
    errors = []
    for line in r.stderr.splitlines():
        m = re.search(r'CONSOLE\(\d+\)\] "(.*)", source: (\S*)', line) or re.search(r':CONSOLE.*?\] "(.*)", source: (\S*)', line)
        if m and re.search(r'Uncaught|Error', m.group(1)) and not PI_ONLY.search(m.group(1) + m.group(2)):
            errors.append(f'{m.group(1)} ({m.group(2).replace(f"http://127.0.0.1:{port}", "")})')
    return r.stdout, errors


def main(argv):
    if not os.path.exists(CHROME):
        print("check_render: warning: Google Chrome isn't installed, pages not rendered")
        return 0
    exp = expectations()
    paths = [a for a in argv if a.startswith('/')] or (list(exp) if '--all' in argv else sample(exp))
    httpd, port = serve()
    failures = []

    def one(path):
        dom, errors = render(port, path)
        txt = text(dom)
        bad = [f'JavaScript error: {e}' for e in errors]
        if len(txt) < 40:
            bad.append('rendered nothing')
        if re.search(r'"error": "not found"|404 · not found', txt):
            bad.append('came back as not found')
        bad += [f"doesn't {desc}" for desc, ok in exp.get(path, []) if not ok(dom, txt)]
        return path, bad

    try:
        with ThreadPoolExecutor(WORKERS) as ex:
            for path, bad in ex.map(one, paths):
                failures += [f'{path}: {b}' for b in bad]
    finally:
        httpd.shutdown()
    if failures:
        print('check_render: these pages don\'t render properly:')
        for f in failures:
            print(f'  {f}')
        return 1
    print(f'check_render: ok ({len(paths)} pages rendered)')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
