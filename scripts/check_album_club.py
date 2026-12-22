#!/usr/bin/env python3
"""Check that album club and the Music Archive on Drive agree, before anything goes to the Pi.

Every album club recording is a levelled copy of an original in the archive: Drive is the master.
For each idea in album-club/album-club.json there must be a folder Music Archive/rad.typo/<title>/
(a "/" in a title is " & " in the folder name, since folders can't hold "/"), and for each recording
a file in it (or a subfolder such as Mixes/) whose name starts with the recording's date:
"YYYY-MM-DD <song> – <version>.ext". Also checks that every album club audio file and photo exists,
and that the record running orders (records.json) point at real recordings.

Run by scripts/sync_album_club.sh; exits 1 (and nothing is sent) if anything is out of step.
The Drive folder is found through Google Drive for desktop's mount; set MUSIC_ARCHIVE to override.
"""
import glob
import json
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
AC = os.path.join(ROOT, 'album-club')


def archive_dir():
    if os.environ.get('MUSIC_ARCHIVE'):
        return os.environ['MUSIC_ARCHIVE']
    hits = glob.glob(os.path.expanduser('~/Library/CloudStorage/GoogleDrive-*/My Drive/Music Archive'))
    return hits[0] if hits else None


def main():
    problems = []
    ideas = json.load(open(os.path.join(AC, 'album-club.json')))
    records = json.load(open(os.path.join(AC, 'records.json')))

    # album club's own files
    for i in ideas:
        if not i.get('photo') or not os.path.exists(os.path.join(ROOT, i['photo'].lstrip('/'))):
            problems.append(f"{i['title']}: photo missing ({i.get('photo')})")
        for r in i['recordings']:
            if not os.path.exists(os.path.join(ROOT, r['src'].lstrip('/'))):
                problems.append(f"{i['title']} {r['date']}: audio missing ({r['src']})")
            if r.get('video') and not os.path.exists(os.path.join(ROOT, r['video'].lstrip('/'))):
                problems.append(f"{i['title']} {r['date']}: video missing ({r['video']})")
    photos = [i.get('photo') for i in ideas]
    for p in {p for p in photos if photos.count(p) > 1}:
        problems.append(f'photo used by more than one idea: {p}')

    # the records point at real recordings
    by_title = {i['title']: i for i in ideas}
    for rid, rec in records.items():
        for n, t in enumerate(rec['tracks'], 1):
            if 'song' in t:
                continue
            i = by_title.get(t['idea'])
            if not i or not any(r['date'] == t['date'] for r in i['recordings']):
                problems.append(f"{rid} track {n}: no album club recording {t['idea']!r} {t['date']}")

    # every recording has its original on Drive
    arc = archive_dir()
    if not arc or not os.path.isdir(arc):
        problems.append('Music Archive not found (is Google Drive for desktop running?); set MUSIC_ARCHIVE to its path')
    else:
        base = os.path.join(arc, 'rad.typo')
        for i in ideas:
            folder = os.path.join(base, i['title'].replace('/', ' & '))
            if not os.path.isdir(folder):
                problems.append(f"{i['title']}: no folder rad.typo/{os.path.basename(folder)} on Drive")
                continue
            names = [os.path.basename(f) for f in glob.glob(os.path.join(glob.escape(folder), '**', '*'), recursive=True)]
            for r in i['recordings']:
                if not any(n.startswith(r['date'] + ' ') for n in names):
                    problems.append(f"{i['title']} {r['date']}: no original on Drive dated {r['date']}")

    n = sum(len(i['recordings']) for i in ideas)
    if problems:
        print(f'album club and the archive are out of step ({len(problems)}):', file=sys.stderr)
        for p in problems:
            print('  ' + p, file=sys.stderr)
        return 1
    print(f'album club checked: {len(ideas)} ideas, {n} recordings, all with their originals on Drive')
    return 0


if __name__ == '__main__':
    sys.exit(main())
