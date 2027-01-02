"""Build a song's "versions" section from a plan: encode the chosen archive recordings, line them up
with the release, and write the result into data/songs.json and media-manifest.json.

    python3 scripts/build_versions.py scripts/versions/<slug>.json            build it
    python3 scripts/build_versions.py scripts/versions/<slug>.json --dry-run  measure only, write nothing
    python3 scripts/build_versions.py scripts/versions/<slug>.json --send     ...then rsync the new MP3s to the Pi

The plan (one JSON file per song, in scripts/versions/):

    {
      "slug": "liminal-depths",
      "folder": "liminal depths",          # the song's folder in the Music Archive (a "/" in a title is " & ")
      "title": "a line from the song's own lyrics",
      "intro": "optional, rare: only to set a scene the list can't",
      "items": [
        {"date": "2023-10-06", "title": "demo", "note": "the song, alone", "kind": "demo",
         "source": "A3. Liminal Depths - Demo.m4a"},             # unique file-name ending within the folder
        {"date": "2025-09-15", "title": "first mix", "note": "...", "kind": "mix",
         "source": "Mixes/2025-09-15 liminal depths – ....mp3", "sync": true},
        {"title": "the release", "note": "...", "kind": "master", "source": "release", "sync": true}
      ]
    }

Rules it applies (see "Song versions" in CLAUDE.md):
- MP3s go to audio/versions/<slug>/NN-<title>-320.mp3, 320k, with all metadata stripped. An original that is
  already a 320k MP3 is copied as it is, not encoded again.
- Each original is copied off Drive and its checksum compared before it is used: reading straight from the Drive
  mount once dropped a block 4 MB in, which cost 20 published versions up to 0.8 s of music (fixed 2027-01-02).
  The last item is the released mp3 itself.
- An existing file is never overwritten with different audio (browsers cache audio for 30 days):
  rename the item instead, or pass --force if the old file was never published.
- "sync": true asks for a ⇄ group. The offset is measured by cross-correlation at several points
  through the song; a version only joins the group if every point agrees (it doesn't drift) and
  the match is strong. At least two members are needed for a group.
- Only this song's files are added to media-manifest.json, so other uncommitted entries are untouched.
Needs ffmpeg/ffprobe and numpy.
"""
import argparse, glob, hashlib, json, os, re, shutil, subprocess, sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = Path(os.environ.get('MUSIC_ARCHIVE', '')) if os.environ.get('MUSIC_ARCHIVE') else next(
    iter(Path.home().glob('Library/CloudStorage/GoogleDrive-*/My Drive/Music Archive/rad.typo')), None)
KINDS = {'demo', 'play along', 'rehearsal', 'mix', 'master', 'sample'}   # sample: someone else's recording that fed into the song; credit it in the note
SR = 8000                        # plenty for lining up music, and quick
POINTS = (0.2, 0.35, 0.5, 0.65, 0.8)  # where in the song to measure the offset
WIN, SEARCH = 10, 20             # seconds of version matched, +/- seconds searched in the release
MIN_STRENGTH, MAX_DRIFT = 0.55, 0.15


def die(msg):
    sys.exit(f"build_versions: {msg}")


def slugify(t):
    return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def duration(path):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                          '-of', 'csv=p=0', str(path)]))


def ncc(win, seg):
    """normalised cross-correlation of seg slid along win (FFT); returns (best index, strength)"""
    n = len(win) + len(seg)
    c = np.fft.irfft(np.fft.rfft(win, n) * np.conj(np.fft.rfft(seg, n)), n)[:len(win) - len(seg) + 1]
    run = np.concatenate([[0], np.cumsum(win.astype(np.float64) ** 2)])   # running sum: np.convolve takes minutes
    energy = np.sqrt(np.maximum(run[len(seg):] - run[:-len(seg)], 0)) * np.linalg.norm(seg) + 1e-9
    c = c / energy
    i = int(np.argmax(c))
    return i, float(c[i])


def offsets(x, ref):
    """for each point in the song: (offset, strength). offset > 0 means the music starts later in x."""
    out = []
    for p in POINTS:
        start = int(len(x) * p)
        seg = x[start:start + SR * WIN]
        lo = max(0, start - SR * SEARCH)
        win = ref[lo:start + SR * (WIN + SEARCH)]
        if len(seg) < SR * WIN or len(win) <= len(seg):
            continue
        i, s = ncc(win, seg)
        out.append((round((start - lo - i) / SR, 3), round(s, 2)))
    return out


def find_source(folder, tail):
    base = ARCHIVE / folder
    if not base.is_dir():
        die(f"no archive folder {base}")
    hits = [p for p in glob.glob(f"{glob.escape(str(base))}/**/*", recursive=True)
            if p.endswith(tail) and '/Stems/' not in p]
    if len(hits) != 1:
        die(f"{len(hits)} files in '{folder}' end with '{tail}'" + ''.join(f"\n  {h}" for h in hits))
    return Path(hits[0])


def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def local_copy(src, tmpdir):
    """a checksummed copy of a Drive original: never stream from the Drive mount, it can drop blocks"""
    dst = tmpdir / f'source{src.suffix}'
    for _ in range(3):
        shutil.copyfile(src, dst)
        if sha256(dst) == sha256(src):
            return dst
    die(f"couldn't get a clean copy of {src}")


def is_320_mp3(path):
    out = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries',
                                   'stream=codec_name,bit_rate', '-of', 'csv=p=0', str(path)], text=True)
    return out.strip().split(',')[:2] == ['mp3', '320000']


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('plan')
    ap.add_argument('--dry-run', action='store_true', help='measure and report, write nothing')
    ap.add_argument('--force', action='store_true', help='overwrite existing MP3s even if they differ')
    ap.add_argument('--send', action='store_true', help="rsync this song's version MP3s to the Pi")
    a = ap.parse_args()

    plan = json.load(open(a.plan))
    slug = plan['slug']
    songs_path = ROOT / 'data/songs.json'
    songs = json.load(open(songs_path))
    if slug not in songs:
        die(f"'{slug}' isn't in data/songs.json (a song gets versions once it has a page)")
    song = songs[slug]
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(song.get('date', ''))):
        die(f"'{slug}' has no full release date yet: versions are for released songs")
    release = ROOT / 'audio' / f'{slug}.mp3'
    if not release.exists():
        die(f"missing the release mp3 {release}")
    if ARCHIVE is None or not ARCHIVE.is_dir():
        die("can't find the Music Archive on Google Drive (set MUSIC_ARCHIVE)")
    items = plan['items']
    if not 3 <= len(items) <= 7:
        print(f"note: {len(items)} versions; CLAUDE.md asks for 3-7", file=sys.stderr)
    if items[-1].get('source') != 'release':
        die("the last item must be the release (\"source\": \"release\")")
    for it in items:
        if it.get('kind') not in KINDS:
            die(f"kind '{it.get('kind')}' for '{it.get('title')}' (use one of {sorted(KINDS)})")
        if re.search(r'\b(memo|phone)\b', f"{it.get('title', '')} {it.get('note', '')}"):
            die(f"'{it['title']}': don't call demos memos or phone recordings; say what stage it shows")

    outdir = ROOT / 'audio/versions' / slug
    ref = decode(release)
    built, n = [], 0
    tmpdir = ROOT / f'audio/versions/.{slug}.tmp'
    tmpdir.mkdir(parents=True, exist_ok=True)
    if not a.dry_run:
        outdir.mkdir(parents=True, exist_ok=True)
    try:
        for it in items:
            if it['source'] == 'release':
                path, url, date = release, f'../audio/{slug}.mp3', song['date']
            else:
                n += 1
                name = f"{n:02d}-{slugify(it['title'])}-320.mp3"
                path, url, date = outdir / name, f'../audio/versions/{slug}/{name}', it['date']
                src = local_copy(find_source(plan['folder'], it['source']), tmpdir)
                tmp = tmpdir / name
                subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-map', '0:a', '-vn',
                                '-map_metadata', '-1', '-write_xing', '1', '-id3v2_version', '0',
                                *(['-c:a', 'copy'] if is_320_mp3(src) else ['-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '320k']),
                                str(tmp)], check=True)
                if path.exists() and sha256(path) != sha256(tmp) and not a.force:
                    die(f"{path.relative_to(ROOT)} exists with different audio. Browsers cache audio for 30 days, "
                        "so give the item a new title (new filename), or use --force if it was never published")
                path = tmp if a.dry_run else path
                if not a.dry_run:
                    os.replace(tmp, path)
            entry = {'date': date, 'title': it['title'], 'note': it['note'], 'src': url, 'kind': it['kind']}
            sync = None
            if it.get('sync'):
                pts = [(0.0, 1.0)] if it['source'] == 'release' else offsets(decode(path), ref)
                offs = [o for o, _ in pts]
                ok = (len(pts) >= 3 and min(s for _, s in pts) >= MIN_STRENGTH
                      and max(offs) - min(offs) <= MAX_DRIFT) or it['source'] == 'release'
                sync = (round(float(np.median(offs)), 3), ok, pts)
            entry['seconds'] = round(duration(path))
            entry['bytes'] = os.path.getsize(path)
            built.append((entry, sync))
    finally:
        if tmpdir.exists():
            for f in tmpdir.iterdir():
                f.unlink()
            tmpdir.rmdir()

    group = [b for b in built if b[1] and b[1][1]]
    grouped = len(group) >= 2
    out = []
    for entry, sync in built:
        if grouped and sync and sync[1]:
            seconds, size = entry.pop('seconds'), entry.pop('bytes')
            entry.update(group='record', offset=sync[0], seconds=seconds, bytes=size)
        out.append(entry)
        mark = '⇄' if 'group' in entry else ' '
        detail = ''
        if sync and sync[2] != [(0.0, 1.0)]:
            detail = '  ' + ' '.join(f"{o:+.2f}@{s}" for o, s in sync[2])
            if not sync[1]:
                detail += '  -> drifts or weak match, not grouped'
        print(f"{mark} {entry['date']:10} {entry['title'][:30]:30} {entry['seconds']:4}s {entry['kind']:9}{detail}")

    if a.dry_run:
        print('dry run: nothing written')
        return

    versions = {'title': plan['title']}
    if plan.get('intro'):
        versions['intro'] = plan['intro']
    versions['items'] = out
    new = {}
    for k, v in song.items():   # keep key order; versions sits after resources
        if k == 'versions':
            continue
        new[k] = v
        if k == 'resources':
            new['versions'] = versions
    if 'versions' not in new:
        new['versions'] = versions
    songs[slug] = new
    songs_path.write_text(json.dumps(songs, indent=2, ensure_ascii=False) + '\n')

    man_path = ROOT / 'media-manifest.json'
    man = json.load(open(man_path))
    for f in sorted(outdir.glob('*.mp3')):
        rel = str(f.relative_to(ROOT))
        man['files'][rel] = {'bytes': f.stat().st_size, 'sha256': sha256(f), 'mtime': int(f.stat().st_mtime)}
    man['files'] = dict(sorted(man['files'].items()))
    man_path.write_text(json.dumps(man, indent=1) + '\n')
    print(f"wrote data/songs.json and {len(out) - 1} files to media-manifest.json")

    if a.send:
        pi = os.environ.get('PI', 'andrewferris@100.80.234.44')
        web = os.environ.get('WEBROOT', '/var/www/html')
        subprocess.run(['rsync', '-a', '--partial', f'{outdir}/', f'{pi}:{web}/audio/versions/{slug}/'], check=True)
        print(f"sent audio/versions/{slug}/ to the Pi")
    else:
        print(f"next: check the page locally, then --send (or rsync audio/versions/{slug}/ to the Pi), "
              f"and commit songs.json with only this song's manifest lines")


if __name__ == '__main__':
    main()
