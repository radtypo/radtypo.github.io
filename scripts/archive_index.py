#!/usr/bin/env python3
"""Keep a list of everything in the Music Archive, made from the folder itself.

    archive_index.py            update the list: new, moved, changed and missing files
    archive_index.py find TEXT  search it (file, folder, source or note)
    archive_index.py note TEXT --file PART_OF_PATH   write a note against one file

The list is "Music Archive/_index/archive.csv" on Drive (not in git: the repo is public). It replaces
the Music Archive Inventory sheet, frozen on 2026-12-21. The folder is the truth and the list follows
it, so there is nothing to type in by hand after adding, renaming or removing a recording: run this.
Notes and sources stay with a file when it moves (matched by size, then name). A missing file keeps its
row, marked with the date it was first missed. The last version is kept beside it as archive.previous.csv.
Set MUSIC_ARCHIVE to use another folder. Standard library only.
"""
import argparse, csv, datetime, os, re, shutil, sys
from collections import defaultdict
from pathlib import Path

COLS = ['path', 'bytes', 'first_listed', 'missing_since', 'source', 'note']
TODAY = datetime.date.today().isoformat()


def archive():
    env = os.environ.get('MUSIC_ARCHIVE')
    hits = [Path(env)] if env else list(Path.home().glob('Library/CloudStorage/GoogleDrive-*/My Drive/Music Archive'))
    if not hits or not hits[0].is_dir():
        sys.exit("archive_index: can't find the Music Archive on Google Drive (set MUSIC_ARCHIVE)")
    return hits[0]


def load(path):
    if not path.exists():
        return []
    with open(path, newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def save(path, rows):
    path.parent.mkdir(exist_ok=True)
    if path.exists():
        shutil.copy2(path, path.with_name('archive.previous.csv'))
    tmp = path.with_name('.archive.tmp')
    with open(tmp, 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, COLS)
        w.writeheader()
        w.writerows(sorted(rows, key=lambda r: r['path'].lower()))
    os.replace(tmp, path)


def scan(root):
    out = {}
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if not (Path(d) == root and x.startswith('_'))]
        for f in files:
            if not f.startswith('.') and f != 'Icon\r':
                p = Path(d) / f
                out[p.relative_to(root).as_posix()] = str(p.stat().st_size)
    return out


def update(rows, disk):
    """rows + what is on disk -> (new rows, what happened)"""
    old = {r['path']: r for r in rows}
    done, log = [], defaultdict(list)
    lost = [r for p, r in old.items() if p not in disk]
    by_size = defaultdict(list)
    for r in lost:
        by_size[r['bytes']].append(r)
    for p, size in disk.items():
        r = old.get(p)
        if r:
            if r['bytes'] != size:
                log['changed'].append(p)
            done.append({**r, 'bytes': size, 'missing_since': ''})
            continue
        same = by_size.get(size, [])
        name = Path(p).name
        hit = next((r for r in same if Path(r['path']).name == name), same[0] if len(same) == 1 else None)
        if hit:
            same.remove(hit)
            lost.remove(hit)
            log['moved'].append(f"{hit['path']}  ->  {p}")
            done.append({**hit, 'path': p, 'missing_since': ''})
        else:
            log['new'].append(p)
            done.append({**dict.fromkeys(COLS, ''), 'path': p, 'bytes': size, 'first_listed': TODAY})
    for r in lost:
        if not r['missing_since']:
            log['missing'].append(r['path'])
        done.append({**r, 'missing_since': r['missing_since'] or TODAY})
    return done, log


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('command', nargs='?', default='update', choices=['update', 'find', 'note'])
    ap.add_argument('text', nargs='?', default='')
    ap.add_argument('--file', help='note: part of the path of the file it belongs to')
    a = ap.parse_args()
    root = archive()
    path = root / '_index' / 'archive.csv'
    rows = load(path)
    if a.command == 'find':
        q = a.text.lower()
        hits = [r for r in rows if q in ' '.join(r.values()).lower()]
        for r in hits:
            print(r['path'], *(f"[{r[k]}]" for k in ('source', 'note') if r[k]),
                  *([f"(missing since {r['missing_since']})"] if r['missing_since'] else []))
        print(len(hits), 'found')
    elif a.command == 'note':
        hits = [r for r in rows if a.file and a.file.lower() in r['path'].lower()]
        if len(hits) != 1:
            sys.exit(f"archive_index: --file matches {len(hits)} files; it must match one")
        hits[0]['note'] = a.text
        save(path, rows)
        print('noted:', hits[0]['path'])
    else:
        disk = scan(root)
        if rows and len(disk) < len([r for r in rows if not r['missing_since']]) * .8:
            sys.exit('archive_index: over a fifth of the archive seems to be gone. Is Drive still syncing? Nothing written.')
        rows, log = update(rows, disk)
        save(path, rows)
        for k in ('new', 'moved', 'changed', 'missing'):
            for x in log[k][:20]:
                print(f'{k}: {x}')
            if len(log[k]) > 20:
                print(f'{k}: ...and {len(log[k]) - 20} more')
        print(f"{len(disk)} files listed; " + ', '.join(f'{len(log[k])} {k}' for k in ('new', 'moved', 'changed', 'missing')))


if __name__ == '__main__':
    main()
