#!/bin/sh
# Copy the site's media (audio, video, release zips, book PDFs) to the Pi.
# Media isn't in git: git holds the code and data, this keeps the heavy files.
#
#   scripts/sync_media.sh            write media-manifest.json, send new/changed files
#   scripts/sync_media.sh --verify   ...then checksum every file on the Pi against the manifest
#   scripts/sync_media.sh --dry-run  show what would be sent, change nothing
#
# Never deletes anything on the Pi. Commit media-manifest.json afterwards.
set -eu
cd "$(dirname "$0")/.."
PI="${PI:-andrewferris@100.80.234.44}"
WEBROOT="${WEBROOT:-/var/www/html}"
MODE="${1:-}"

python3 scripts/media_manifest.py   # writes media-manifest.json and media-files.txt (scratch list)

if [ "$MODE" = "--dry-run" ]; then
  rsync -a --dry-run --itemize-changes --files-from=media-files.txt . "$PI:$WEBROOT/"
else
  rsync -a --partial --info=progress2 --files-from=media-files.txt . "$PI:$WEBROOT/" 2>/dev/null \
    || rsync -a --partial --progress --files-from=media-files.txt . "$PI:$WEBROOT/"
fi
rm -f media-files.txt

if [ "$MODE" = "--verify" ]; then
  python3 -c "import json;[print(f\"{v['sha256']}  {k}\") for k,v in json.load(open('media-manifest.json'))['files'].items()]" \
    | ssh "$PI" "cd $WEBROOT && sha256sum -c --quiet" && echo "pi matches media-manifest.json"
fi
