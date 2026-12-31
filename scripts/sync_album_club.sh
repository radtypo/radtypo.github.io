#!/bin/sh
# Copy album club's private files (song list, record and album running orders, audio, photos) to the Pi.
# They aren't in git (the repo is public); the page's code is, and arrives with git pull.
# The whole folder sits behind the band's login (album-club/.htaccess).
#
#   scripts/sync_album_club.sh            send new/changed files, remove ones dropped here
#   scripts/sync_album_club.sh --dry-run  show what would change, change nothing
#
# Drive is the master: scripts/check_album_club.py runs first and stops the sync if any recording
# has no original in the Music Archive (or a file, photo or record track is missing).
#
# Unlike sync_media.sh this does delete, but only inside album-club/audio/ and
# album-club/images/ and album-club/video/: an idea taken out here (not Andrew's, dropped) comes off the Pi too.
set -eu
cd "$(dirname "$0")/.."
PI="${PI:-andrewferris@100.80.234.44}"
WEBROOT="${WEBROOT:-/var/www/html}"
DRY=""
[ "${1:-}" = "--dry-run" ] && DRY="--dry-run --itemize-changes"

# never send a broken list, or anything without its original in the Music Archive on Drive
python3 scripts/check_album_club.py
ssh "$PI" "mkdir -p $WEBROOT/album-club/audio $WEBROOT/album-club/images $WEBROOT/album-club/video"
# shellcheck disable=SC2086
rsync -a $DRY --delete album-club/audio/ "$PI:$WEBROOT/album-club/audio/"
# shellcheck disable=SC2086
rsync -a $DRY --delete album-club/images/ "$PI:$WEBROOT/album-club/images/"
mkdir -p album-club/video
# shellcheck disable=SC2086
rsync -a $DRY --delete album-club/video/ "$PI:$WEBROOT/album-club/video/"
# shellcheck disable=SC2086
rsync -a $DRY album-club/album-club.json album-club/records.json album-club/albums.json "$PI:$WEBROOT/album-club/"
if [ -z "$DRY" ]; then
  echo "album club synced: $(python3 -c "import json;a=json.load(open('album-club/album-club.json'));print(len(a),'ideas,',sum(len(i['recordings']) for i in a),'recordings')")"
fi
