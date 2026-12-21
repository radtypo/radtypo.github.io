// album club curated playlist page (cc_rt3.5, cc_rt4): Chris's running order of album club recordings, laid out like a release page:
// title, details, artwork, then the numbered tracklist. Press a track (or "play the playlist") and it plays through in order.
// The running orders live in /album-club/records.json (private, like album-club.json): each track is either
// {idea, date}, pointing at one album club recording, or a released song {title, song, src, seconds}.
(function () {
    const id = document.body.dataset.record;
    const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const clock = s => { const t = Math.floor(s || 0); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
    const when = r => r.approx ? r.date.slice(0, 4) : `${MONTHS[+r.date.slice(5, 7) - 1]} ${r.date.slice(0, 4)}`;
    const el = document.getElementById('rec');

    Promise.all(['/album-club/records.json', '/album-club/album-club.json'].map(u => fetch(u, { cache: 'no-cache' }).then(r => r.json())))
        .then(([records, ideas]) => {
            const rec = records[id];
            if (!rec) { el.innerHTML = '<p class="meta">record not found. <a href="/album-club/">← album club</a></p>'; return; }
            document.title = `${rec.title} — album club — rad.typo`;
            const tracks = rec.tracks.map(t => {
                if (t.song) return { title: t.title, src: t.src, seconds: t.seconds, sub: 'released', href: `/songs/${t.song}.html` };
                const idea = ideas.find(i => i.title === t.idea);
                const r = idea && idea.recordings.find(x => x.date === t.date);
                if (!r) return { title: t.idea, missing: true, sub: 'not in album club yet' };
                return { title: idea.title, src: r.src, seconds: r.seconds, sub: [r.note, when(r)].filter(Boolean).join(' · ') };
            });
            const total = tracks.reduce((s, t) => s + (t.seconds || 0), 0);
            el.innerHTML = `
                <h2 class="rec-title">${esc(rec.title)}</h2>
                <p class="meta">${tracks.length} songs · ${clock(total)} · chris's running order · work in progress</p>
                ${rec.cover ? `<figure class="rec-art"><img src="${esc(rec.cover)}" alt=""></figure>` : ''}
                <div class="rec-head"><h3>tracklist</h3><button type="button" class="btn" id="rec-play">play the playlist</button></div>
                <ol class="rec-tracks">${tracks.map((t, i) => `
                    <li class="rec-track${t.missing ? ' gone' : ''}" data-i="${i}"${t.missing ? '' : ' role="button" tabindex="0"'}>
                        <span class="rec-n">${i + 1}.</span>
                        <span class="rec-t">${t.href ? `<a href="${t.href}">${esc(t.title)}</a>` : esc(t.title)}<span class="rec-sub">${esc(t.sub)}</span></span>
                        <span class="rec-time">${t.seconds ? clock(t.seconds) : ''}</span>
                        <span class="rec-bar" aria-hidden="true"><span></span></span>
                    </li>`).join('')}
                </ol>`;

            // one <audio> for the whole record: a track plays, then the next, to the end
            const audio = new Audio(); audio.preload = 'none';
            let cur = -1;
            const rows = [...el.querySelectorAll('.rec-track')];
            const play = i => {
                while (i < tracks.length && tracks[i].missing) i++;
                if (i >= tracks.length) { cur = -1; return paint(); }
                if (i === cur) { audio.paused ? audio.play().catch(() => {}) : audio.pause(); return; }
                cur = i; audio.src = tracks[i].src; audio.play().catch(() => {}); paint();
            };
            function paint() {
                rows.forEach((r, i) => {
                    r.classList.toggle('current', i === cur);
                    const d = isFinite(audio.duration) ? audio.duration : tracks[i].seconds;
                    r.querySelector('.rec-time').textContent = i === cur ? `${clock(audio.currentTime)} / ${clock(d)}` : (tracks[i].seconds ? clock(tracks[i].seconds) : '');
                    r.querySelector('.rec-bar span').style.width = i === cur && d ? Math.min(100, 100 * audio.currentTime / d) + '%' : '0';
                });
                document.getElementById('rec-play').textContent = cur < 0 ? 'play the playlist' : audio.paused ? 'play' : 'pause';
            }
            ['play', 'pause', 'timeupdate', 'loadedmetadata'].forEach(e => audio.addEventListener(e, paint));
            audio.addEventListener('ended', () => play(cur + 1));
            el.addEventListener('click', e => {
                if (e.target.closest('a')) return;
                if (e.target.closest('#rec-play')) return play(cur < 0 ? 0 : cur);
                const bar = e.target.closest('.rec-bar');
                const row = e.target.closest('.rec-track');
                if (!row || row.classList.contains('gone')) return;
                const i = +row.dataset.i;
                if (bar && i === cur && isFinite(audio.duration)) { const b = bar.getBoundingClientRect(); audio.currentTime = (e.clientX - b.left) / b.width * audio.duration; return; }
                play(i);
            });
            // space plays/pauses anywhere but a text box (site-wide rule); after Tab, it presses the focused row or button
            let spaceVia = 'pointer';   // how you last moved: a click/tap hands space to the player, Tab hands it to the focused control
            addEventListener('pointerdown', () => { spaceVia = 'pointer'; }, true);
            addEventListener('keydown', e => { if (e.key === 'Tab') spaceVia = 'keyboard'; }, true);
            const spaceIsOurs = e => { const t = e.target instanceof Element ? e.target : document.body;
                return e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && !t.closest('input, textarea, select, [contenteditable], audio, video') && (t === document.body || spaceVia === 'pointer'); };
            document.addEventListener('keydown', e => { if (spaceIsOurs(e)) { e.preventDefault(); e.stopPropagation(); play(cur < 0 ? 0 : cur); } }, true);
            el.addEventListener('keydown', e => {
                const row = e.target.closest('.rec-track');
                if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); play(+row.dataset.i); }
            });
            paint();
        });
})();
