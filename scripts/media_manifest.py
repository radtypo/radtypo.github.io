"""List the site's media (the files .gitignore keeps out of git) with size and sha256.
Writes media-manifest.json (committed) and media-files.txt (rsync's file list, deleted after).
Run by scripts/sync_media.sh."""
import hashlib, json, os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.chdir(ROOT)
PATTERNS = ['audio/**/*.mp3', 'audio/**/*.wav', 'videos/*.mp4', 'videos/versions/*/*.mp4', 'videos/versions/*/*.jpg', 'releases/*.zip', 'releases/*.mp4', 'downloads/*.pdf']

def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()

files = sorted({str(p) for pat in PATTERNS for p in Path('.').glob(pat) if p.is_file()})
old = {}
if Path('media-manifest.json').exists():
    old = json.load(open('media-manifest.json'))['files']
manifest = {}
for f in files:
    size = os.path.getsize(f)
    prev = old.get(f)
    # reuse the old checksum when size and mtime are unchanged (hashing 1 GB each run is slow)
    if prev and prev['bytes'] == size and prev.get('mtime') == int(os.path.getmtime(f)):
        manifest[f] = prev
    else:
        manifest[f] = {'bytes': size, 'sha256': sha256(f), 'mtime': int(os.path.getmtime(f))}
json.dump({'note': 'media served from the Pi but kept out of git; see scripts/sync_media.sh',
           'files': manifest}, open('media-manifest.json', 'w'), indent=1)
open('media-manifest.json', 'a').write('\n')
open('media-files.txt', 'w').write('\n'.join(files) + '\n')
print(f"{len(files)} media files, {sum(v['bytes'] for v in manifest.values()) / 1e6:.0f} MB")
