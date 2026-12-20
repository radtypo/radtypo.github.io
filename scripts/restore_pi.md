# Rebuilding the Pi from a backup

`scripts/backup_pi.sh` writes `~/Backups/radtypo-pi/radtypo-pi-YYYY-MM-DD.tar.gz` daily. If the SD card
dies, this gets the site back on a fresh card. The site's code is in git and its media is on the Mac;
the backup holds everything else.

1. **Flash a new card** with Raspberry Pi OS Lite (64-bit is fine), hostname `radtypo`, user
   `andrewferris`, SSH on. Boot it on the LAN.
2. **Copy the newest backup over** and unpack it somewhere safe, not over `/` yet:
   `scp ~/Backups/radtypo-pi/radtypo-pi-<date>.tar.gz andrewferris@<pi-lan-ip>:` then
   `mkdir ~/restore && tar xzf radtypo-pi-*.tar.gz -C ~/restore`.
3. **Packages:** `sudo apt install apache2 php libapache2-mod-php certbot python3-certbot-apache fail2ban ufw git`
   (the full list from the old Pi is in `~/restore/packages.txt`). Install Tailscale
   (`curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up`: it gets a new address,
   so update `PI=` in the scripts or ssh config) and cloudflared (Cloudflare's apt repository).
4. **Put the config back** (as root, from `~/restore`): `etc/apache2`, `etc/letsencrypt`,
   `etc/cloudflared`, `etc/ssh/sshd_config.d`, `etc/ufw`, `etc/fail2ban/jail.local`, `etc/fail2ban/jail.d`,
   `etc/NetworkManager/system-connections`, the two `cloudflared*.service` files into
   `/etc/systemd/system`, and `home/andrewferris/.cloudflared`. Keep owners root and modes as they were
   (`tar` preserves them if you extract as root with `-p`). Enable the Apache modules the config uses:
   `sudo a2enmod rewrite headers expires remoteip ssl`.
5. **The site:** `sudo git clone https://github.com/radtypo/radtypo.github.io.git /var/www/html`, owner
   `andrewferris`; copy back `var/www/html/data/*` and `var/www/html/api` from the backup. Then from the
   Mac: `scripts/sync_media.sh --verify` and `scripts/sync_album_club.sh`.
6. **Jobs:** `crontab ~/restore/crontab-andrewferris.txt` and `sudo crontab ~/restore/crontab-root.txt`;
   copy `home/andrewferris/*.sh` and `works-event` back to the home folder.
7. **Start it:** `sudo systemctl daemon-reload && sudo systemctl enable --now cloudflared apache2 fail2ban`,
   `sudo ufw enable`. Check https://radtypo.com/ and `sudo certbot renew --dry-run`.

Things a backup can't hold: the Tailscale login (re-run `tailscale up`) and the Mac's SSH key on the Pi
(it's in `authorized_keys`, restored in step 4 via `home/andrewferris/.ssh`, or copy it with `ssh-copy-id`).
