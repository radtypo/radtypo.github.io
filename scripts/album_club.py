#!/usr/bin/env python3
"""Album club tools: add a recording, recompute keys, check and add a photo.

    album_club.py add SOURCE --date YYYY-MM-DD --note "first pass" [--title IDEA] [--wt NAME] [--approx] [--video]
    album_club.py keys
    album_club.py photo IMAGE --title IDEA [--name rta-20260920-157] [--check-only]

Runs on the Mac only (never the Pi) and needs the tools venv, which has librosa, OpenCV and Pillow:

    python3 -m venv ~/.venvs/radtypo-tools
    ~/.venvs/radtypo-tools/bin/pip install -r scripts/requirements-tools.txt
    ~/.venvs/radtypo-tools/bin/python scripts/album_club.py ...

add: SOURCE must be the original in the Music Archive on Drive (Drive is the master), in the idea's
  folder rad.typo/<title>/ (a "/" in a title is " & "), named "YYYY-MM-DD ..." to match --date. The
  title defaults to that folder's name. The copy is levelled to -14 LUFS (two-pass loudnorm), trimmed
  of dead air (50ms frames under -50 dBFS; 0.15s kept before, 0.75s after, 0.5s fade out), encoded
  at 320k with no metadata, to album-club/audio/<slug>/<date>.mp3. The tempo is measured on the
  middle 90s and folded to the idea's other recordings (half/double); the idea's key is recomputed
  from all its recordings. A new idea also needs a photo (see photo) before the sync will send it.
  --video (SOURCE is a video, e.g. one showing the chords): also makes album-club/video/<slug>/<date>.mp4,
  untrimmed, at most 720px on its short side, H.264 with the same levelled audio and no metadata, and sets the
  recording's "video"; the page then plays it in place of the photo. The mp3 is still made (key, tempo, download).
keys: recompute every idea's key from all its recordings (slow: run after a batch of adds).
photo: a photo must be exclusive to album club: never a photo, crop or other frame of a moment the
  main site (or another album club idea) already shows. Checked two ways: a difference hash over the
  whole image and centre crops (catches the same picture), and ORB features + RANSAC (catches crops
  and other frames of one moment). Still look by eye: feature matching misses smooth images. If it's
  clear, it's saved as a fresh 900px JPEG with no metadata and set as the idea's photo.
Afterwards: scripts/sync_album_club.sh (it runs check_album_club.py first).
"""
import argparse, datetime, glob, hashlib, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AC = ROOT / 'album-club'
DATA = AC / 'album-club.json'
LUFS, FLOOR_DB, BITRATE = -14, -50, '320k'
PHOTO_WIDTH = 900
SAME_PICTURE, SAME_MOMENT = 40, 50     # dHash bits (of 256) / RANSAC inliers that mean "already used"
LOOK_BY_EYE = 15                       # inliers worth a look (unrelated photos score up to ~25)


def need(*mods):
    try:
        return [__import__(m) for m in mods]
    except ImportError as e:
        sys.exit(f"album_club: {e.name} is missing. Run with ~/.venvs/radtypo-tools/bin/python "
                 "(see the top of this file to set it up)")


def archive():
    env = os.environ.get('MUSIC_ARCHIVE')
    hits = [Path(env)] if env else [Path(p) for p in glob.glob(
        os.path.expanduser('~/Library/CloudStorage/GoogleDrive-*/My Drive/Music Archive'))]
    if not hits or not hits[0].is_dir():
        sys.exit("album_club: can't find the Music Archive on Google Drive (set MUSIC_ARCHIVE)")
    return hits[0] / 'rad.typo'


def load():
    return json.loads(DATA.read_text(encoding='utf-8')) if DATA.exists() else []


def save(ideas):
    ideas.sort(key=lambda i: max(r['date'] for r in i['recordings']), reverse=True)
    DATA.write_text(json.dumps(ideas, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def slugify(t):
    return re.sub(r'[^a-z0-9]+', '-', t.lower().replace("'", '')).strip('-')


# ── keys ─────────────────────────────────────────────────────────────────
NOTES = ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b']
# Krumhansl-Kessler and Temperley profiles (major, minor), averaged
PROFILES = (([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
             [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]),
            ([5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4],
             [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4]))


def chroma(src):
    """mean chroma of up to 90s (skipping the first 30s of long recordings) and the duration"""
    librosa, np = need('librosa', 'numpy')
    p = str(ROOT / src.lstrip('/'))
    d = librosa.get_duration(path=p)
    y, sr = librosa.load(p, sr=22050, mono=True, offset=max(0.0, min(30.0, d - 90)), duration=min(90, d))
    c = librosa.feature.chroma_cqt(y=librosa.effects.harmonic(y), sr=sr,
                                   tuning=librosa.estimate_tuning(y=y, sr=sr)).mean(axis=1)
    return src, (c / c.sum()).tolist(), d


def key_of(chromas):
    """weighted by sqrt(duration), so a long take counts more without drowning the rest"""
    (np,) = need('numpy')
    tot = sum(np.array(c) * np.sqrt(d) for c, d in chromas)
    tot = tot / tot.sum()
    score = {}
    for major, minor in PROFILES:
        for mode, prof in (('major', major), ('minor', minor)):
            for t in range(12):
                score[f'{NOTES[t]} {mode}'] = score.get(f'{NOTES[t]} {mode}', 0) + np.corrcoef(tot, np.roll(prof, t))[0, 1] / 2
    top = sorted(score.items(), key=lambda kv: -kv[1])
    return top[0][0], round(float(top[0][1] - top[1][1]), 3)


def cmd_keys(a):
    from concurrent.futures import ProcessPoolExecutor
    ideas = load()
    srcs = [r['src'] for i in ideas for r in i['recordings']]
    with ProcessPoolExecutor(3) as ex:   # more workers make this Mac swap
        got = {s: (c, d) for s, c, d in ex.map(chroma, srcs)}
    for i in ideas:
        before = i.get('key')
        i['key'], i['key_margin'] = key_of([got[r['src']] for r in i['recordings']])
        if before != i['key']:
            print(f"{i['title']:36} {before} -> {i['key']} (margin {i['key_margin']})")
    save(ideas)
    close = [f"{i['title']} ({i['key']}, {i['key_margin']})" for i in ideas if i['key_margin'] < 0.02]
    print('close calls:', ', '.join(close) or 'none')


# ── add ──────────────────────────────────────────────────────────────────
def cmd_add(a):
    librosa, np = need('librosa', 'numpy')
    src = Path(a.source).resolve()
    base = archive().resolve()
    if base not in src.parents:
        sys.exit(f"album_club: {src} isn't in the Music Archive's rad.typo folder: put the original on Drive first")
    folder = src.relative_to(base).parts[0]
    title = a.title or folder.replace(' & ', '/')
    if folder != title.replace('/', ' & '):
        sys.exit(f"album_club: the file is in '{folder}', not the folder for '{title}'")
    if not src.name.startswith(a.date):
        sys.exit(f"album_club: the original's name must start with its date ({a.date}); rename it on Drive first")
    if re.search(r'\b(memo|phone)\b', a.note):
        sys.exit("album_club: don't call a recording a memo or phone recording: say what stage it shows")

    ideas = load()
    idea = next((i for i in ideas if i['title'] == title), None)
    slug = (Path(idea['recordings'][0]['src']).parent.name if idea and idea['recordings'] else slugify(title))
    out = AC / 'audio' / slug
    out.mkdir(parents=True, exist_ok=True)
    name, k = f'{a.date}.mp3', 1
    while (out / name).exists():
        name, k = f'{a.date}-{k}.mp3', k + 1

    with tempfile.TemporaryDirectory() as tmpd:
        # work from a checksummed copy: streaming straight from the Drive mount can drop blocks of a file
        drive, src = src, Path(tmpd) / f'source{src.suffix}'
        digest = lambda p: hashlib.sha256(p.read_bytes()).digest()
        for _ in range(3):
            shutil.copyfile(drive, src)
            if digest(src) == digest(drive):
                break
        else:
            sys.exit(f"album_club: couldn't get a clean copy of {drive}")
        wav = os.path.join(tmpd, 'level.wav')
        meas = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(src), '-af',
                               f'loudnorm=I={LUFS}:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'],
                              capture_output=True, text=True).stderr
        m = json.loads(meas[meas.rindex('{'):meas.rindex('}') + 1])
        af = (f"loudnorm=I={LUFS}:TP=-1.5:LRA=11:linear=true:measured_I={m['input_i']}:measured_TP={m['input_tp']}"
              f":measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}")
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-af', af, '-ar', '44100', '-ac', '2', wav], check=True)
        y, sr = librosa.load(wav, sr=22050, mono=True)
        F = int(sr * 0.05)
        n = len(y) // F
        db = 20 * np.log10(np.sqrt((y[:n * F].reshape(n, F) ** 2).mean(1)) + 1e-9)
        on = np.where(db > FLOOR_DB)[0]
        if not len(on):
            sys.exit('album_club: the recording is silent')
        start = max(0, on[0] * F / sr - 0.15)
        end = min(len(y) / sr, (on[-1] + 1) * F / sr + 0.75)
        length = end - start
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{start:.2f}', '-i', wav, '-t', f'{length:.2f}',
                        '-af', f'afade=t=in:d=0.01,afade=t=out:st={length - 0.5:.2f}:d=0.5',
                        '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', BITRATE, str(out / name)], check=True)
        seg = y[int(start * sr):int(end * sr)]
        mid = len(seg) // 2
        seg = seg[max(0, mid - 45 * sr):mid + 45 * sr]
        bpm = float(np.atleast_1d(librosa.beat.beat_track(y=seg, sr=sr, hop_length=128)[0])[0])
        if a.video:
            vout = AC / 'video' / slug
            vout.mkdir(parents=True, exist_ok=True)
            vname = name[:-4] + '.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-vf', "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'", '-af', af,
                            '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'libx264', '-crf', '23', '-preset', 'slow',
                            '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart',
                            str(vout / vname)], check=True)

    if idea is None:
        idea = {'title': title, 'recordings': []}
        ideas.append(idea)
    if idea['recordings']:
        med = float(np.median([r['bpm'] for r in idea['recordings']]))
        bpm = next((c for c in (bpm, bpm / 2, bpm * 2) if abs(c - med) / med < 0.12), bpm)
    rec = {'date': a.date, 'bpm': round(bpm), 'seconds': round(length),
           'src': f'/album-club/audio/{slug}/{name}', 'note': a.note,
           'added': datetime.date.today().isoformat()}   # the page marks it new for 14 days
    if a.wt:
        rec['wt'] = a.wt
    if a.approx:
        rec['approx'] = True
    if a.video:
        rec['video'] = f'/album-club/video/{slug}/{vname}'
    idea['recordings'] = sorted(idea['recordings'] + [rec], key=lambda r: r['date'])
    idea['key'], idea['key_margin'] = key_of([chroma(r['src'])[1:] for r in idea['recordings']])
    save(ideas)
    print(f"{title}: {a.date} '{a.note}' {round(bpm)} bpm, {round(length)}s, key now {idea['key']} "
          f"(margin {idea['key_margin']})")
    if not idea.get('photo'):
        print(f"new idea: give it a photo before syncing:  album_club.py photo IMAGE --title '{title}'")


# ── photo ────────────────────────────────────────────────────────────────
def cmd_photo(a):
    cv2, np, PIL = need('cv2', 'numpy', 'PIL')
    from PIL import Image, ImageOps
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
    except ImportError:
        pass

    def open_rgb(p):
        return ImageOps.exif_transpose(Image.open(p)).convert('RGB')

    def dhashes(im):
        w, h = im.size
        crops = [im] + [im.crop(((w - w * f) / 2, (h - h * f) / 2, (w + w * f) / 2, (h + h * f) / 2)) for f in (0.8, 0.65)]
        sq = min(w, h)
        crops.append(im.crop(((w - sq) / 2, (h - sq) / 2, (w + sq) / 2, (h + sq) / 2)))
        out = []
        for c in crops:
            g = np.asarray(c.convert('L').resize((17, 16), Image.LANCZOS), dtype=float)
            out.append((g[:, 1:] > g[:, :-1]).flatten())
        return out

    orb = cv2.ORB_create(1500)

    def features(im):
        g = cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2GRAY)
        s = 800 / max(g.shape)
        g = cv2.resize(g, None, fx=s, fy=s) if s < 1 else g
        k, d = orb.detectAndCompute(g, None)
        return (k, d) if d is not None and len(k) > 20 else None

    ideas = load()
    idea = next((i for i in ideas if i['title'] == a.title), None)
    if idea is None:
        sys.exit(f"album_club: no idea called '{a.title}' (add a recording first)")
    cand = open_rgb(a.image)
    ch, cf = dhashes(cand), features(cand)
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    others = {i['photo'].split('/')[-1] for i in ideas if i.get('photo') and i is not idea}
    tracked = subprocess.run(['git', 'ls-files'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    refs = [str(ROOT / p) for p in tracked
            if p.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')) and '/thumbs/' not in p]
    refs += [str(AC / 'images' / f) for f in sorted(others)]
    worst, maybe = [], []
    for p in refs:
        try:
            im = open_rgb(p)
        except Exception:
            continue
        dist = min(int((x != y).sum()) for x in ch for y in dhashes(im))
        inliers = 0
        rf = features(im) if cf else None
        if cf and rf:
            m = bf.knnMatch(cf[1], rf[1], k=2)
            good = [x for x, y in (pair for pair in m if len(pair) == 2) if x.distance < 0.75 * y.distance]
            if len(good) >= 10:
                A = np.float32([cf[0][g.queryIdx].pt for g in good])
                B = np.float32([rf[0][g.trainIdx].pt for g in good])
                _, mask = cv2.findHomography(A, B, cv2.RANSAC, 5.0)
                inliers = int(mask.sum()) if mask is not None else 0
        if dist <= SAME_PICTURE or inliers >= SAME_MOMENT:
            worst.append((inliers, dist, os.path.relpath(p, ROOT)))
        elif inliers >= LOOK_BY_EYE:
            maybe.append((inliers, os.path.relpath(p, ROOT)))
    if worst:
        print('album_club: this photo (or a crop or another frame of the same moment) is already used:')
        for inl, dist, p in sorted(worst, reverse=True)[:5]:
            print(f'  {p}   ({inl} matching features, hash distance {dist})')
        sys.exit(1)
    print(f'clear of {len(refs)} site and album club images (still look by eye: smooth images can slip through)')
    for inl, p in sorted(maybe, reverse=True)[:5]:
        print(f'  worth a look: {p} ({inl} matching features)')
    if a.check_only:
        return
    name = (a.name or slugify(Path(a.image).stem)) + '.jpg'
    dest = AC / 'images' / name
    if dest.exists():
        sys.exit(f'album_club: album-club/images/{name} already exists (choose --name)')
    w, h = cand.size
    if w > PHOTO_WIDTH:
        cand = cand.resize((PHOTO_WIDTH, round(h * PHOTO_WIDTH / w)), Image.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    cand.save(dest, 'JPEG', quality=85, optimize=True, progressive=True)   # a fresh file: no EXIF, no GPS
    idea['photo'] = f'/album-club/images/{name}'
    save(ideas)
    print(f"{a.title}: photo {idea['photo']}")


def main():
    ap = argparse.ArgumentParser(description='album club tools (see the top of this file)')
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('add', help='add an archive recording to an idea')
    p.add_argument('source')
    p.add_argument('--date', required=True)
    p.add_argument('--note', required=True)
    p.add_argument('--title')
    p.add_argument('--wt', help='working title')
    p.add_argument('--approx', action='store_true', help='only the year is known (date as YYYY-01-01)')
    p.add_argument('--video', action='store_true', help='the source is a video: keep it, shown in place of the photo')
    sub.add_parser('keys', help="recompute every idea's key")
    p = sub.add_parser('photo', help='check a photo is exclusive, then make it an idea\'s photo')
    p.add_argument('image')
    p.add_argument('--title', required=True)
    p.add_argument('--name', help='file name without .jpg (default: from the image)')
    p.add_argument('--check-only', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'add' and not re.fullmatch(r'\d{4}-\d{2}-\d{2}', a.date):
        sys.exit('album_club: --date must be YYYY-MM-DD')
    {'add': cmd_add, 'keys': cmd_keys, 'photo': cmd_photo}[a.cmd](a)


if __name__ == '__main__':
    main()
