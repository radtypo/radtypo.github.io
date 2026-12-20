# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

rad.typo is a pure static website for an independent music artist based in Derry, UK. No build system, no package manager, no framework — files are served directly from an Apache server running on a Raspberry Pi 3B+. The site is also mirrored on GitHub Pages.

## No Build Process

There is no `npm`, `make`, `build`, or test command. Edit files directly and they are live. To preview locally, serve files with any static server (e.g. `python3 -m http.server`).

## Architecture

The site uses a **JSON + template system**:

- **`data/songs.json`** — single source of truth for all song metadata (title, date, lyrics, artwork filename, audio filename, equipment, credits, resources)
- **`data/poems.json`** — same for poetry/written works
- **`song-template.html`** — single HTML file that serves all song pages; reads the song ID from the URL path/query param, fetches `songs.json`, and renders content client-side
- **`poems-template.html`** — same pattern for poem pages
- **`data/releases.json`** — all release metadata, keyed by release id (title, visible, date, format, stock, catalog binary, carousel, tracks, download, price, shipping, stripeLinks)
- **`release-template.html`** — single HTML file that serves all release pages; reads the id from `?id=` or the `/releases/<id>.html` path, fetches `releases.json`, and renders carousel, tracklist, price, shipping and buy buttons client-side
- **`index.html`** — homepage; unified chronological list with filter buttons (songs / poems / releases). Its list is generated from `data/*.json` by `scripts/build_lists.py`

**Generated pages:** `scripts/build_pages.py` copies each template to `songs/<slug>.html`, `poems/<slug>.html` and `releases/<slug>.html` with the `<head>` filled in (title, description, artwork, canonical URL), so link previews and search engines see the real page without running JavaScript. The body is the template unchanged; its script still reads the slug from the path. Edit the templates, never the generated files, then rebuild (`build_sitemap.py` runs it; the pre-commit hook refuses a commit whose pages are out of date). Each generated `<head>` also preloads the first image its page shows (`<link rel="preload" as="image" fetchpriority="high">`: a released song's or poem's artwork, a painting's artwork, otherwise a release's first carousel image), so the artwork, most of a page's weight, downloads alongside the script instead of after it has read `data/*.json`. Unreleased songs get no preload. Demo songs get no page; unreleased songs get title + "out soon" only. There are no rewrites: a slug with no generated page is a real 404, served by `404.html` (`ErrorDocument`; 403s show it too). 301 redirects are in place for old paths: `/writing/` → `/poems/`, `/albums/` → `/releases/`.

## Adding Content

**New song:** Add an entry to `data/songs.json`, place the audio file in `audio/` (media is not in git: run `scripts/sync_media.sh` to copy it to the Pi, then commit the updated `media-manifest.json`), and place artwork in `images/`. The homepage list and `sitemap.html` follow from the data (see below): never edit their lists by hand. `radio.html` picks the song up automatically once its `date` is a full `YYYY-MM-DD` on or before today. Add an `"mp3 download"` entry to `resources` (`../audio/<slug>.mp3`). Set `"hideDetails": true` to hide the details box until it's populated. Every released song carries the same credits: `"credits": {"engineering_production": "rad.typo", "mixed_mastered": "caolán austin"}`, plus `track.release_date` (e.g. `"december 4, 2026"`) and `track.isrc`. ISRCs run in publication order within each year (`gxdwy25000NN`, `gxdwy26000NN`; the unreleased liminal depths tracks already hold theirs) and never change once assigned. A credited name listed in `creditLinks` in `song-template.html` links to their site wherever it appears in credits (caolán austin → caolanaustin.com, cahir o'doherty → instagram.com/cahirod); add a person there, not in `songs.json`. Extra credits go in the same object and render from their key (e.g. `"additional_guitars": "brendan austin"` shows as "additional guitars"). Every released song offers its master as `audio/<slug>.wav` ("wav download (16-bit / 44.1 kHz)") straight after the mp3.

**Song versions** (from 2026-12-19; every released song has one): an optional `"versions"` object on a song in `songs.json` (`title`, `items`, rarely `intro`) adds a collapsible "versions" section between details and resources: the `title` heads it (no quote marks) and is a line from the song's own lyrics, chosen to speak to how it was made (birthday cake: "the one that took all night to make"; what now: "just take as long as you think you need"), quoted exactly but joined onto one line. Under it comes a one-line count ("7 recordings, 2020–2025"), then the list, oldest first (dates show as "mar 2020"). Normally there is no intro sentence: the list tells the story. An optional `intro` (one plain sentence, between heading and count) is only for setting a scene the list can't: the one use so far is the steve albini song, "written on may 7, 2024, the day steve albini died." Don't add one to summarise the list. There is no visible player: each row is its own transport (▶/❚❚, elapsed time, a seek bar on the current row, ←/→ for ±5s), each version with its own hidden `<audio>`, made on first press (`renderVersions` in `song-template.html`). While a ⇄ version plays, its partners are quietly loaded at the matching moment, so a switch crossfades (150ms) at once; if the new file isn't ready, its row shows "buffering" and the old one keeps playing until it is. The row's second line is `kind · note`, so a note shouldn't repeat the title or the kind (no "as released", no ": play along"). Each item has `date`, `title`, `note`, `src`, `kind` (demo, play along, rehearsal, mix, master; never "memo" or "phone": every demo was made in Logic, so say what stage it shows: sketch, first pass, new verses), `seconds` and `bytes`. Items that share a `group` are the same arrangement and are marked ⇄: switching between them mid-song keeps the same moment, and `offset` (seconds) is how much later the music starts in that file, measured by cross-correlating the audio. The files come from the Music Archive on Drive, as MP3s in `audio/versions/<slug>/`, with metadata stripped. Edit each story down to 3–7 versions; the last item is the released mp3 itself. Only mark versions ⇄ that line up with the release all the way through: check the offset at several points, and leave out any version that drifts. The audio is cached for 30 days, so a changed file needs a new filename. **Builder:** write a plan in `scripts/versions/<slug>.json` (`liminal-depths.json` is the worked example: each item names its archive file by a unique ending, `"sync": true` asks for ⇄, the last item is `"source": "release"`), then `python3 scripts/build_versions.py scripts/versions/<slug>.json` (`--dry-run` to measure first, `--send` to rsync the MP3s). It encodes the MP3s, measures the offset at five points and only groups versions that hold steady and match strongly, refuses to overwrite a published file with different audio, writes the song's `versions` into `songs.json` and adds only that song's files to `media-manifest.json`. Needs ffmpeg and numpy.

**New poem:** Same pattern using `data/poems.json`.

**New release:** Add an entry to `data/releases.json` (use `hard-hitter` as the reference for field shapes; a release that is a web page elsewhere, like the 404 essay or the fugazi set builder, has `"type": "page"`, `artwork` and `link`: the homepage, thumbnails, feed and `sitemap.xml` all follow `link`), put artwork in `images/`. It appears on the homepage once `"visible": true`, dated by `listed` if set (a painting's `date` is the year it was painted; `listed` is the day it went on the site), else `date`, which must then be a full `YYYY-MM-DD`. Don't hand-write a page in `releases/`: `scripts/build_pages.py` generates `/releases/<id>.html` from `release-template.html`. A vinyl release's `format.cutBy` (`{"name", "url"}`) names who cut it on the release page's format line, linked ("lathe cut by loose hair": both lathe cuts). Buy buttons appear only once `stripeLinks` are non-null. Stock lives only in `stock.remaining` in `releases.json`: the release page and the homepage (`<span data-stock="<id>">`, filled by JS; its text is just a no-JS fallback) both read it, and 0 shows as "sold out". After a sale, update `stock.remaining` (optionally the fallback text too). Tracks link to `/songs/<slug>.html` by default; add `"link": false` to a track to show it as plain text (e.g. unpublished songs). To preview before rebuilding, open `/release-template.html?id=<id>`.

**Homepage list and sitemap (generated):** `scripts/build_lists.py` writes `index.html`'s `<ul id="items-list">` and `sitemap.html`'s tree, chronological list and stats line from `data/*.json`; the rest of both pages is hand-written. Listed: released songs (not demos), poems, and releases with `"visible": true`, newest first; on the same date releases come before songs, songs before poems. A song or poem with a full future date becomes a hidden `data-pending` homepage row that the page's script reveals on the day; it joins the sitemap at the next rebuild. A page-type release links straight to its `link` when that's a path on this site, otherwise to its release page. The pre-commit hook runs `build_lists.py --check`.

After adding content, run `python3 scripts/build_sitemap.py` (runs `build_lists.py` first and rebuilds the generated pages last) and `python3 scripts/build_thumbs.py` to regenerate `sitemap.xml` (what robots.txt points search engines at; it lists whatever index.html and sitemap.html link to) and `feed.xml` (the RSS feed, built from the homepage list: entries with a full date on or before today, newest first; rerun it on a new entry's release day if it was added early).

## Album club (`/album-club/`, behind a password)

The band's works in progress (from 2026-12-19): every idea with a shape, from the Music Archive's rad.typo folder (Andrew's own work only: no Udio-generated audio, nothing by Caolán or anyone else), newest first, each with its recordings, a stage-of-work note (sketch, first pass, demo…: never "memo" or "phone"), estimated key and tempo, working titles, and one photo of its own. A player deck in rad.io's proportions (photo and controls half each; a 128px photo beside the title on phones) plays in order by default through whatever the filters (month grid, search, key, major/minor, tempo, sort) show; shuffle and "most developed" are toggles. "Most developed" plays one recording per idea: a recording marked `"best": true` in the JSON wins, otherwise the newest that isn't a band rehearsal. Each idea in the list carries its photo as a 40px thumbnail. Photos must be exclusive to album club: never a photo, a crop of one, or another frame of the same moment that the main site uses. Linked quietly from every page's footer.

- **Login:** HTTP Basic auth, one shared user `band`. The password file is on the Pi only (`/etc/apache2/.htpasswd-album-club`, made with `sudo htpasswd -B -c … band`), never in git. `album-club/.htaccess` only asks for it over https (Cloudflare's `CF-Visitor` header); a plain-http visit is refused and redirected to the https address, so the password never travels in the clear. Everything in the folder is `Cache-Control: private, no-cache` (Cloudflare keeps no copy) and `X-Robots-Tag: noindex`. `build_sitemap.py` leaves `/album-club/` out (`PRIVATE`).
- **In git:** only the code (`index.html`, `album-club.js`, `list.js`, `album-club.css`, `record.js`, `rt3-5/index.html`, `rt4/index.html`, `.htaccess`). **Not in git** (the repo is public): `album-club.json` (the ideas), `records.json` (the record running orders), `audio/` (MP3s, levelled to -14 LUFS, silence trimmed from both ends, metadata stripped) and `images/` (900px JPEGs saved fresh, no metadata; photos never already used elsewhere on the site). `.gitignore` lists them; `scripts/sync_album_club.sh` copies them to the Pi (`--dry-run` to preview). **Drive is the master:** every recording goes into the Music Archive (`rad.typo/<title>/`, a "/" in a title is " & ") and the inventory sheet first, then album club gets its levelled copy. The sync runs `scripts/check_album_club.py` first and sends nothing if any recording lacks an original on Drive whose name starts with its date, or if an audio file, photo or record track is missing.
- **Curated playlists** (from 2026-12-20): `/album-club/rt3-5/` (cc_rt3.5) and `/album-club/rt4/` (cc_rt4) are Chris's running orders for the next two records, titled with his initials, laid out like a release page (title, details line, artwork, numbered tracklist; press a track or "play the playlist" and it plays through in order). Linked from the "curated playlists" line under album club's heading. `record.js` reads `records.json`: `{id: {title, cover, tracks: [{idea, date} | {title, song, src, seconds}]}}`; an `{idea, date}` track points at one album club recording, a `{song}` track at a released song (its page and public mp3).
- **Tools** (`scripts/album_club.py`, Mac only, run with the tools venv `~/.venvs/radtypo-tools/bin/python`; set it up from `scripts/requirements-tools.txt`): `add SOURCE --date --note [--wt] [--approx]` levels a Drive original to -14 LUFS, trims dead air, encodes 128k with no metadata into `album-club/audio/<slug>/<date>.mp3`, measures tempo and recomputes the idea's key (it refuses a file that isn't in the archive's `rad.typo/<title>/` folder or whose name doesn't start with its date); `keys` recomputes every idea's key; `photo IMAGE --title` checks a photo is exclusive (difference hash over crops + ORB/RANSAC against every site image and the other ideas' photos; still look by eye) and saves it as a fresh 900px JPEG. Then `scripts/sync_album_club.sh`.
- **Data:** `album-club.json` is `[{title, key, key_margin, photo, link?, recordings: [{date, bpm, seconds, src, note, wt?, group?, offset?}]}]`; `wt` is a working title (shown after the bpm), `link` an optional `{href, text}` on the idea's heading (druid mechanics → its poem). A recording known only by its year carries `"approx": true` (stored as `YYYY-01-01`, shown as the year, lights no month in the grid; the archive files it under the same date with "date approximate" in the sheet's notes). The Music Archive inventory sheet ("All files" + "Song names" tabs) and the Drive folders are kept in step with every change.

## Released vs Unreleased (date convention)

**Sample credits:** an optional `"samples": [{"credit": "…", "url": "…"}]` on a song in `songs.json` prints a small "sample: …" line (linked if `url` is set) under its lyrics.

A song is **released** only when its `date` in `songs.json` is a full `YYYY-MM-DD` on or before today (UTC). An optional `"liveFrom": "YYYY-MM-DD"` overrides that check only (the page still shows `date`), to switch a song on early; song page, rad.io and telemetry all honour it. A **year-only date** (e.g. `"2026"`) or a future date means **unreleased**:

- `song-template.html` shows only the title + "out soon" (no artwork, player, lyrics, chords or downloads; `noindex`), so a guessed `/songs/<slug>.html` URL can't play or reveal the track.
- `radio.html` skips it.
- Don't list or link it anywhere (homepage, sitemap, release tracklists — use `"link": false` on release tracks).

To release a song, set its real `YYYY-MM-DD` date, run `build_sitemap.py` (the homepage and sitemap follow), and remove `"link": false` from its track in any release in `data/releases.json`.

Note: `data/songs.json` itself is public, so unreleased lyrics/chords there are readable by anyone who fetches the file — only the audio is actually protected (by not being on the server, or by `.htaccess`).

**Unreleased mixes** (`album-staging/`): never in git (the repo is public) and never on the web. The one exception is the chosen archive versions of a released song, in `audio/versions/` (see Song versions above), which the user approved on 2026-12-19. `.gitignore` ignores the folder and `.htaccess` blocks it, except `method-to-her-madness-mastertest-300626.mp3`, which the hidden loudness audit page plays. Keep working mixes on the Mac only; don't copy them to the Pi.

**Test demos:** mark a song `"demo": true` in `songs.json` (currently `the-most-generic-experience-ever`, `old-enough-to-handle-it`, `late-stage-capitalismz`). The entry stays, but it is never listed or linked; `song-template.html` shows it as "not found" (same as a nonexistent slug) and `radio.html` skips it. Its audio must also be blocked with `Require all denied` in `.htaccess` (as is all of `/audio/jets-to-oblivia/` until that album is out) — the flag hides pages, `.htaccess` protects the file. The files stay out of git like all media.

## "Don't Count Me" Cookie

Visiting any page with `?me=1` sets cookie `rt_me=1` (1 year, `Path=/`, `SameSite=Lax`); `?me=0` clears it (`js/status.js`, which every page loads; the `me` param is then stripped from the URL). `.htaccess` sets env var `rt_me` from that cookie, and the Pi's vhost config logs those requests to `me_access.log` instead of `other_vhosts_access.log`.

## Consistent Page Structure

All content pages share the same head/header/footer/status-bar pattern:

**Title + link preview:** `<title>` and `og:title` are `x — rad.typo` (em dash; the homepage is just `rad.typo`). Every public page carries `description`, `og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `og:site_name`, `twitter:card` and `canonical`; pages kept out of search add `<meta name="robots" content="noindex">`.

**`<head>` (font + favicon)** — every page, before its own `<style>`/stylesheets:
```html
<link rel="preload" href="/fonts/ibm-plex-mono-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/fonts.css">
<link rel="stylesheet" href="/css/tokens.css?v=4">      <!-- design tokens: colour, type scale, spacing -->
<link rel="stylesheet" href="/css/site.css?v=10">  <!-- shared components: header, status bar, rows, sections, buttons, footer -->
<link rel="alternate" type="application/rss+xml" title="rad.typo" href="/feed.xml">
<link rel="icon" href="/favicon.svg?v=3" type="image/svg+xml">
<link rel="icon" href="/favicon.ico?v=3" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3">
```

**Design system:** `css/tokens.css` holds every colour, size and space (type scale 12/14/16/18/21/24px, ratio 8:7; spacing 4/8/12/16/24/32/48/64px; colours ink/paper/muted/rule/wash/link, plus faint for the footer's album club link only). `css/site.css` styles the shared components by their existing class names. A page's own `<style>` keeps only what is unique to it, using `var(--…)` tokens rather than raw px or hex. Change a component in `site.css`, never by copying it into a page. `styleguide.html` (noindex) shows every component. Load order is fonts.css → tokens.css → site.css → the page's own `<style>`, so a page can override a component when it truly must. Phones (one breakpoint, `max-width: 600px`) change spacing and layout, never the type scale.

**Deliberate design exceptions** (keep them; the user decided 2026-12-04): (1) the one shadow, `--shadow-sheet`, on painting photos in release pages: the paintings are on white paper and without it the sheet's edge disappears into the page; (2) dithered figures with tap-to-load colour (`.swap`): the essay's Hans Haacke figure (in an essay about what bytes cost, the light image is part of the argument) and the live-room photo at the foot of the fugazi set builder (1-bit PNG made at the width it's shown, 800px; its caption states both file sizes, so remake it and update them together). The homepage image view stays full colour. Also outside the system on purpose: `lwb/` and the older works in `machines/` (standalone works with their own design; `machines/fugazi/`, the set builder, uses the system), the hidden loudness tool's warning colours, `book-builder.html` (internal tool). Fade nothing with `opacity` for text: use `--muted` (7:1), as upcoming rows do.

**Cache-busting:** CSS and JS are cached for 7 days by browsers and Cloudflare (images and audio 30 days, fonts a year, HTML never: `.htaccess`, which needs the Pi's `headers` and `expires` Apache modules, enabled 2026-12-04), so whenever you change `css/site.css`, `css/tokens.css` or `js/status.js`, bump the `?v=N` on its link in every page (including `styleguide.html`) and in the snippet above. Pages themselves (HTML) and `data/*.json` are always served fresh.

**Typography:** IBM Plex Mono, self-hosted in `fonts/` (latin subset: 400, 400 italic, 700; OFL in `fonts/OFL.txt`). `css/fonts.css` defines the `@font-face` rules and `--mono`. Always use `font-family: var(--mono)`, never bare `monospace` (it bypasses the font). Sole exception: the "rad.typo" wordmark (`.site-title, .header h1` in `fonts.css`) deliberately stays system `monospace`. The latin subset has no arrows, box drawing, □■ or █░ glyphs; those fall back per character to the system monospace font. Fonts and favicons are cached for a year (`.htaccess`): to change a favicon, redraw it with `python3 scripts/make_icons.py` (edit the drawing there; it keeps the grid at ~70% of the canvas so Google's circular crop doesn't clip it, and also draws `images/og-card.png`, the link-preview card), keep the filename and bump the `?v=N` on its three `<link>` hrefs in every page (and here); to change a font, give it a new filename.

**Header:**
```html
<header class="header">
    <a href="/" class="back">← home</a>
    <h1><a href="/" class="site-title">rad.typo</a></h1>
    <div class="status">
        derry: <span id="weather-temp">-</span>°C <span id="weather-icon">⛅</span> |
        kp: <span class="kp-circle"></span><span id="kp-value">-</span> |
        cpu: <span id="cpu-temp">-</span>°C<span class="breathing-dots"></span>
    </div>
</header>
```

**Footer:**
```html
<footer class="footer">
    └─ <a href="/infrastructure.html">infra<span class="footer-long">structure</span></a> | <a href="/telemetry.html">telemetry</a> | <a href="/sitemap.html">sitemap</a> | <a href="/rss.html">rss</a><span class="footer-club"><span class="footer-sep"> | </span><a href="/album-club/">album club</a></span>
</footer>
```

The album club link is the band's, so it sits quieter than the rest: `--faint` (3.5:1, the one colour below `--muted`, used nowhere else) via `.footer-club` in `site.css`; on phones it drops to its own line so the main footer still fits on one.

**Status bar JS** (`js/status.js`, loaded as `/js/status.js?v=N`: JS/CSS are cached for 7 days by browsers and Cloudflare, so bump `?v=N` in every page whenever you change it) — all pages include `KP_COLORS`, `updateCpuTemp()` (reads `/api/stats.json`), `updateSky()` (weather + Kp, read from the Pi's own `/data/telemetry.json`, never from Open-Meteo/NOAA directly), a sessionStorage restore IIFE (runs immediately, keys: `rt_weather`, `rt_kp`, `rt_cpu`), and polling intervals (CPU: 30s, weather/KP: 5min). The IIFE restores cached values synchronously on load for smooth transitions between pages.

When adding or auditing a page, verify it matches this structure exactly — use `poems-template.html` as the reference.

## Live Telemetry (telemetry.html, "a day in derry")

`scripts/telemetry_stats.py` (Python 3 stdlib only) runs on the Pi every 5 minutes from cron, as a user in the `adm` group so it can read `/var/log/apache2`:

```
*/5 * * * * /usr/bin/python3 /var/www/html/scripts/telemetry_stats.py >/dev/null 2>&1
```

It reads `other_vhosts_access.log` and `.1` (and `.2.gz` only while yesterday isn't recorded yet, since logrotate runs ~06:25), counts visitors, plays, data sent, `here_now` and `listening_now`, reads the CPU temperature and `vcgencmd get_throttled` (null if unavailable), and every 15 minutes fetches Open-Meteo (Derry) and NOAA Kp so visitors' browsers never call outside services (on failure it keeps the last good values and marks them `stale`). Moon phase is computed locally. Run `python3 scripts/telemetry_stats.py --backfill` once to also read the `.N.gz` rotations and add every past day to history (it never duplicates or deletes days). `--logs`, `--out`, `--now` and `--no-fetch` exist for testing.

- **Counting rules:** visitor = distinct IP + user agent per day with a non-asset request; play = first request for a song's audio by a visitor within 30 minutes; plays count only for released songs (same rule as above: full date on or before today, not `demo`). Skipped: my own visits (Apache routes them to `me_access.log`), IPs in `scripts/telemetry_exclude.txt`, private/Tailscale ranges, bots (user-agent regex), and statuses other than 200/206.
- **Privacy:** IP + user agent are hashed with a random salt that exists only in memory for one run; no IP or user agent is ever written. `scripts/telemetry_exclude.txt` (one IP per line) holds my own IPs, so it's gitignored and created by hand on the Pi; `.htaccess` denies all of `/scripts/`.
- **Outputs** (in `data/`, written atomically, generated on the Pi and **never committed**: both are in `.gitignore`): `telemetry.json` (rewritten every run, read by `telemetry.html`) and `telemetry-history.json` (persistent: one record per finished day, a rolling ~24h list of sensor samples, the last good sky data).
- **Energy:** `ESTIMATED_WATTS` (top of the script, 3.4) is an estimate, not a measurement: energy today = watts × hours since local midnight, per visit = that ÷ visitors. Always shown as "est." on the page.
- **Battery hook (future sensor):** when `data/power.json` exists (`{"battery_pct": 71, "volts": 12.6, "charging": true}`, written by whatever reads the sensor), its fields are copied into `telemetry.json` with an hourly series and the overnight low; otherwise `"battery": null` and the page shows "battery sensor coming". `power.json` is gitignored too.

`telemetry.html` polls `/data/telemetry.json` and `/api/stats.json` (memory/disk/uptime) every 60s while the tab is visible. Charts are inline SVG, no libraries. The shared header's `js/status.js` reads its weather and Kp from `telemetry.json` too, so visitors' browsers never contact outside services.

## Radio Player

`radio.html` plays every released song (same rule as above), newest first in the queue, shuffled by default (Fisher-Yates bag, so nothing repeats until all have played). Layout: the artwork large beside title, scrubber (a native range input), transport and toggles (shuffle · loop · lyrics), "up next", then the queue with thumbnails (`data/thumbs.json`). Everything is inline in the page; no autoplay: it cues a song and waits for play.

- **Remembers** (localStorage): `rt_radio_resume` (the song you were on and the second you reached, so the button reads "resume 2:14"; saved as soon as a song is chosen, then once a second) and `rt_radio_lyrics` (lyrics open or closed). Durations are cached per tab in sessionStorage (`rt_radio_durations`), probed one file at a time, metadata only, to spare the Pi.
- **Lyrics** come from `songs.json`; only `<em>` passes through, everything else is escaped.
- **Keys:** space play/pause, ← → 10 s, shift+← → or `n`/`p` previous/next, `s` shuffle, `l` loop. Media keys and the lock screen work through the Media Session API.
- A file that fails to load is struck through and skipped; after as many failures in a row as there are songs, it stops trying.

## Key Files

| File | Purpose |
|------|---------|
| `data/songs.json` | All song metadata |
| `data/poems.json` | All poem metadata |
| `song-template.html` | Song page template |
| `poems-template.html` | Poem page template |
| `data/releases.json` | All release metadata (stock, price, shipping, stripe links, tracks) |
| `release-template.html` | Release page template (`/releases/<id>.html` via `.htaccess`) |
| `index.html` | Homepage (chronological feed with filters) |
| `sitemap.html` | Full site map (tree + chrono views): its lists and stats line are generated by `scripts/build_lists.py` |
| `radio.html` | rad.io: artwork-led shuffle player with lyrics, resume and keyboard (see Radio Player) |
| `songs/`, `poems/`, `releases/*.html` | Generated pages (`scripts/build_pages.py`); `releases/` also holds release media (zips, videos, stills) |
| `404.html` | The not-found page Apache serves for missing (and blocked) URLs; links must be site-absolute |
| `scripts/clean_images.py` | Keeps camera metadata (GPS above all) out of images. `--strip FILE…` removes EXIF/XMP losslessly (jpegtran; rotates pixels if the photo relied on an orientation tag). The pre-commit hook (`scripts/pre-commit`, install once per clone with `ln -sf ../../scripts/pre-commit .git/hooks/pre-commit`) refuses commits adding images with metadata, or whose generated pages are out of date. A photo already published with GPS needs a new filename after cleaning (images are cached 30 days). |
| `media-manifest.json` | Every media file the Pi serves but git doesn't hold (`audio/`, `videos/`, `releases/*.zip|*.mp4`, `downloads/*.pdf`): size + sha256. Written by `scripts/sync_media.sh`, which rsyncs media to the Pi (never deletes; `--dry-run`, `--verify`). Masters also live in Google Drive. |
| `releases.html` | Changelog page rendered from generated `data/commits.json` (not a release list) |
| `.htaccess` | Caching, access blocks, 301 redirects, `ErrorDocument` |
| `api/stats.json` | Raspberry Pi server stats (CPU temp, uptime, etc.) |
| `scripts/telemetry_stats.py` | Pi cron script: logs + sensors + sky → `data/telemetry.json` (see Live Telemetry) |
| `telemetry.html` | "a day in derry" live page, reads `data/telemetry.json` |
| `css/fonts.css` + `fonts/` | Self-hosted IBM Plex Mono and `--mono` |
| `css/tokens.css` | Design tokens: colours, type scale, spacing, lines, widths |
| `css/site.css` | Shared components (header, status bar, rows, sections, buttons, tables, footer) |
| `styleguide.html` | Component specimen (noindex): check here after changing `site.css` |
| `favicon.svg`, `favicon.ico`, `apple-touch-icon.png` | Catalogue-grid tab icon (ICO/PNG drawn pixel-exact from the SVG design), all generated by `scripts/make_icons.py` |
| `images/og-card.png` | 1200×630 link-preview card (`og:image` on the main pages), generated by `scripts/make_icons.py` |
| `scripts/build_thumbs.py` → `images/thumbs/`, `data/thumbs.json` | Thumbnails for the homepage's "images · list" view (images is the default: `<head>` picks the view before first paint, list only if the visitor chose it; without JS there is only the list): one 384px colour JPEG per entry (paintings cropped to their painted area), with a `?v=` build stamp in `data/thumbs.json` so rebuilt thumbnails beat the 30-day image cache. The grid is built in the browser from the homepage list itself, so it follows the same order, filters and pending rules; an entry without artwork shows as a text tile. Needs Pillow; rerun after adding content (only changed artwork is rebuilt). Only a click stores a choice, in `localStorage` (`rt_view`). In the filter row and the switch, the selected item is ink and underlined; hover turns others ink, never underlines (`site.css`). |
| `scripts/build_sitemap.py` → `sitemap.xml`, `feed.xml`, `rss.html` | Search-engine sitemap (what `robots.txt` points at), RSS feed, and the "latest" list on `rss.html` (the human page the footer's rss link opens; browsers show `feed.xml` as raw code, and browser XSLT is being retired, so no feed stylesheet); rerun after adding content |
| `scripts/build_fugazi.py` → `machines/fugazi/shows.json` | Compact show data (~134 KB) for the fugazi set builder (release □□□□■□□□, page `machines/fugazi/`), from `~/fugazi-project/data/fugazi-shows.json` (setlists: Alex Mitrani's Repeatr, GPL-3.0; show details from the Fugazi Live Series). `shows.json` is shared under GPL-3.0 too, and the page's credits section names everyone in the data's history: keep it complete. Rerun only if that source changes. |
| `scripts/check_site.py` | Hygiene checks, run by the pre-commit hook: every tracked JSON parses; every `.js` file and inline `<script>` passes `node --check`; every file `songs.json`, `poems.json`, `releases.json` and `thumbs.json` point at exists (media: in the staged `media-manifest.json`; unreleased songs skipped); no image in `images/` goes unused; a newly added image is under 300 KB (1200px wide at most, JPEG quality ~82). **Unreleased artwork** stays out of `images/` (which is public, in git and on the Pi) until release day: keep it in `album-staging/artwork/` (ignored and blocked) and move it in when the song comes out. |
| `scripts/check_render.py` | Renders pages in headless Chrome from the working copy (through a local server) and checks they show their content: a song its title, lyrics and versions; a poem its title and text; a release its title; the homepage its whole list; rad.io its queue; and that no page throws a JavaScript error (requests for Pi-only files like `/api/stats.json` are ignored). The pre-commit hook renders a sample (the main pages plus the richest song, poem and release, ~4s) whenever an `.html`, `.js`, `.css` or `.json` file is committed; `--all` renders every page (~25s), and paths can be given (`/songs/muriel.html`). Needs Google Chrome; skipped with a warning without it. |
| `scripts/backup_pi.sh` | Backs up everything on the Pi that git doesn't hold (tunnel, Apache, certificates, SSH/firewall, crontabs, network, home-folder scripts, telemetry history, subscribers) to `~/Backups/radtypo-pi/` on the Mac (private, never git or a synced folder; newest 30 kept); media isn't included, since the Mac is its master. `--list` shows the newest backup. `scripts/restore_pi.md` rebuilds a Pi from one. |
| `scripts/build_pages.py` → `songs/`, `poems/`, `releases/*.html` | One static page per song, poem and release: its template with the `<head>` filled in for link previews and search engines. `--check` (run by the pre-commit hook) fails if any page is missing, stale or orphaned. Run by `build_sitemap.py`. |

## Design Constraints (Intentional)

No JS frameworks, no database, no build pipeline, monospace typography (one self-hosted font, no third-party font services), self-hosted on low-power hardware. Avoid introducing dependencies or build steps — keep it static and vanilla. Use sed or Python for bulk text replacements when needed (note: sed fails on multi-byte UTF-8 characters like `└──` — use Python instead).
