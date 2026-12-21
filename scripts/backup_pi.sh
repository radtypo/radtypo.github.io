#!/bin/sh
# Back up everything on the Pi that git doesn't hold, so a dead SD card costs an evening, not the site.
#
#   scripts/backup_pi.sh            write ~/Backups/radtypo-pi/radtypo-pi-YYYY-MM-DD.tar.gz, keep the newest 30
#   scripts/backup_pi.sh --list     list what's in the newest backup
#
# What's in it (a few MB): the tunnel config and credentials, Apache config (including the album club
# password file), the Let's Encrypt certificates and keys, SSH, firewall and fail2ban settings, both
# crontabs, the network connection, the stats and telemetry scripts in the home folder, and the
# site's files that only exist on the Pi: telemetry history, subscribers, the subscribe log, commits.
# Plus a list of installed packages. Not included: media (audio, video, album club audio and images),
# which the Mac already holds as the master and scripts/sync_media.sh / sync_album_club.sh restore.
#
# The backups hold secrets and visitors' email addresses, so they stay in a private folder on the
# Mac (mode 700), never in git or a synced cloud folder. scripts/restore_pi.md says how to use one.
# Runs daily from launchd (~/Library/LaunchAgents/com.radtypo.backup-pi.plist) when the Mac is awake.
set -eu
PI="${PI:-andrewferris@100.80.234.44}"
DEST="${BACKUP_DIR:-$HOME/Backups/radtypo-pi}"
KEEP=30
LIMIT="${BACKUP_LIMIT:-600}"    # seconds: the most the copy may take (a normal run is well under a minute)

mkdir -p "$DEST" && chmod 700 "$DEST"

if [ "${1:-}" = "--list" ]; then
  newest=$(ls -1t "$DEST"/radtypo-pi-*.tar.gz 2>/dev/null | head -1)
  [ -n "$newest" ] || { echo "no backups in $DEST"; exit 1; }
  echo "$newest"; tar tzf "$newest"; exit 0
fi

out="$DEST/radtypo-pi-$(date +%F).tar.gz"
tmp="$out.part"
trap 'rm -f "$tmp"' EXIT
# If the connection drops (the Mac sleeps, the wifi changes), ssh gives up after a minute of silence
# rather than waiting for ever; alarm is the backstop (macOS has no timeout command).
# shellcheck disable=SC2087
perl -e 'alarm shift; exec @ARGV or die' "$LIMIT" \
  ssh -o ConnectTimeout=20 -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$PI" 'sudo sh -s' > "$tmp" <<'REMOTE' || { echo "backup_pi: $(date '+%F %H:%M') the copy from the pi failed or took over ${LIMIT}s" >&2; exit 1; }
set -e
H=/home/andrewferris
W=/var/www/html
S=$(mktemp -d)
dpkg --get-selections > "$S/packages.txt"
crontab -u andrewferris -l > "$S/crontab-andrewferris.txt" 2>/dev/null || true
crontab -l > "$S/crontab-root.txt" 2>/dev/null || true
ufw status verbose > "$S/ufw-status.txt" 2>/dev/null || true
(cd "$W" && git log -1 --format='%H %cd %s' > "$S/site-commit.txt")
uname -a > "$S/uname.txt"
cd /
tar czf - --ignore-failed-read --warning=no-file-changed \
  etc/cloudflared etc/systemd/system/cloudflared.service etc/systemd/system/cloudflared-update.service \
  etc/apache2 etc/letsencrypt \
  etc/ssh/sshd_config etc/ssh/sshd_config.d \
  etc/ufw etc/fail2ban/jail.local etc/fail2ban/jail.d \
  etc/NetworkManager/system-connections etc/hostname etc/hosts \
  var/spool/cron/crontabs \
  home/andrewferris/.cloudflared home/andrewferris/.ssh/authorized_keys home/andrewferris/.gitconfig \
  home/andrewferris/radtypo-telemetry.sh home/andrewferris/fetch_commits.sh \
  home/andrewferris/analyze_logs.sh home/andrewferris/check_dns.sh \
  home/andrewferris/works-event \
  var/www/html/data/telemetry-history.json var/www/html/data/subscribers.csv \
  var/www/html/data/subscribe_log.txt var/www/html/data/commits.json var/www/html/api \
  -C "$S" .
rm -rf "$S"
REMOTE

# a truncated or empty stream must never replace a good backup
gzip -t "$tmp" && [ "$(tar tzf "$tmp" | wc -l)" -gt 20 ] || { rm -f "$tmp"; echo "backup_pi: backup failed or incomplete" >&2; exit 1; }
mv "$tmp" "$out" && chmod 600 "$out"
ls -1t "$DEST"/radtypo-pi-*.tar.gz | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done
echo "backup_pi: $out ($(du -h "$out" | cut -f1), $(tar tzf "$out" | wc -l | tr -d ' ') files)"
