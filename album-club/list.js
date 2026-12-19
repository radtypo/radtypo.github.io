// list player for album club: the versions-timeline row design (▶/❚❚, elapsed, seek bar on the current row),
// one <audio> per row, made on first press. Rows sharing a `group` carry the position across (with `offset`),
// waiting with a "buffering" chip until the new file has audio there, then crossfading.
(function () {
    const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const clock = s => { const t = Math.floor(s || 0); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
    const when = d => d.length >= 7 ? `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : d;
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const VOL = (() => { const a = document.createElement('audio'); a.volume = 0.5; return a.volume === 0.5; })();
    const players = [];

    function mount(root, items) {
        root.classList.add('plist');
        root.innerHTML = items.map((it, i) => `<li class="p-row" role="button" tabindex="0" data-i="${i}">
            <span class="p-state" aria-hidden="true">▶</span>
            <span class="p-date">${when(it.date)}</span>
            <span class="p-title">${esc(it.title)}${it.group ? '<span class="p-sync" title="same take: switch mid-song and it keeps your place">⇄</span>' : ''}</span>
            <span class="p-time">${it.seconds ? clock(it.seconds) : ''}</span>
            <a class="p-get" href="${it.src}" download>mp3</a>
            <span class="p-note">${[it.kind, it.note].filter(Boolean).map(esc).join(' · ')}</span>
            <span class="p-bar" aria-hidden="true"><span></span></span></li>`).join('');
        const els = [];
        let cur = -1, pending = -1, fading = null;
        const me = { pause: () => { pending = -1; els.forEach(a => a && a.pause()); cur = -1; paint(); } };
        players.push(me);

        const el = i => {
            if (els[i]) return els[i];
            const a = new Audio(); a.preload = 'auto'; a.src = items[i].src;
            ['play', 'pause', 'timeupdate', 'ended', 'waiting', 'playing', 'loadedmetadata'].forEach(e => a.addEventListener(e, paint));
            a.addEventListener('play', () => { players.forEach(p => p !== me && p.pause()); els.forEach(o => o && o !== a && o !== fading && o.pause()); });
            a.addEventListener('play', () => root.dispatchEvent(new CustomEvent('plist-play', { bubbles: true, detail: { i, root } })));
            a.addEventListener('ended', () => { if (i === cur) root.dispatchEvent(new CustomEvent('plist-ended', { bubbles: true, detail: { i, root } })); });
            return (els[i] = a);
        };
        const aligned = (f, t) => Math.max(0, el(f).currentTime - (items[f].offset || 0) + (items[t].offset || 0));
        const has = (a, t, ahead) => { for (let k = 0; k < a.buffered.length; k++) if (a.buffered.start(k) <= t + 0.05 && a.buffered.end(k) >= Math.min(t + ahead, (a.duration || 1e9) - 0.1)) return true; return false; };

        function play(i) {
            if (i === cur) { const a = el(i); pending = -1; a.paused ? a.play().catch(() => {}) : a.pause(); return; }
            const prev = cur, pa = prev >= 0 ? el(prev) : null, a = el(i);
            cur = i;
            const same = pa && items[i].group && items[i].group === items[prev].group && pa.currentTime > 0;
            if (!same) { pending = -1; pa && pa.pause(); if (a.readyState) a.currentTime = 0; a.volume = 1; a.play().catch(() => {}); return paint(); }
            pending = i;
            const target = () => aligned(prev, i), t0 = performance.now();
            const swap = () => {
                if (pending !== i) return; pending = -1;
                a.currentTime = target();
                if (pa.paused) { a.volume = 1; a.play().catch(() => {}); return paint(); }
                fading = pa; a.volume = VOL ? 0 : 1;
                a.play().then(() => {
                    if (!VOL) { pa.pause(); fading = null; return; }
                    const s = performance.now();
                    const f = n => { const k = Math.min(1, (n - s) / 150); a.volume = k; pa.volume = 1 - k; if (k < 1) requestAnimationFrame(f); else { pa.pause(); pa.volume = 1; fading = null; paint(); } };
                    requestAnimationFrame(f);
                }, () => { fading = null; });
            };
            if (has(a, target(), 1.5)) return swap();
            let lead = 0.4;   // aim a little ahead; double it each time the playing version catches up
            a.currentTime = target() + lead;
            const wait = () => {
                if (pending !== i) return;
                const t = target();
                if (has(a, t, 1) || performance.now() - t0 > 8000) return swap();
                if (a.currentTime < t && !a.seeking) a.currentTime = t + (lead = Math.min(lead * 2, 6));
                setTimeout(wait, 120);
            };
            paint(); wait();
        }
        function paint() {
            root.querySelectorAll('.p-row').forEach(r => {
                const i = +r.dataset.i, it = items[i], a = els[i], isCur = i === cur, pend = i === pending;
                const loading = isCur && a && !a.paused && a.readyState < 3 && !fading;
                const sounding = pend ? els.findIndex((e, k) => k !== i && e && !e.paused) : -1;
                const t = sounding >= 0 ? aligned(sounding, i) : (isCur && a ? a.currentTime : 0);
                const d = isCur && a && isFinite(a.duration) ? a.duration : it.seconds;
                r.classList.toggle('current', isCur);
                r.querySelector('.p-state').textContent = (isCur && a && !a.paused) || pend ? '❚❚' : '▶';
                r.querySelector('.p-time').innerHTML = pend || loading ? '<span class="chip">buffering</span>' : isCur && t > 0 ? `${clock(t)} / ${clock(d)}` : (it.seconds ? clock(it.seconds) : '');
                r.querySelector('.p-bar span').style.width = isCur && d ? Math.min(100, 100 * t / d) + '%' : '0';
            });
        }
        const pick = e => {
            if (e.target.closest('.p-get')) return;
            const r = e.target.closest('.p-row'); if (!r) return;
            const b = e.target.closest('.p-bar'), i = +r.dataset.i;
            if (b && i === cur && isFinite(el(i).duration)) { const x = b.getBoundingClientRect(); el(i).currentTime = el(i).duration * Math.min(1, Math.max(0, (e.clientX - x.left) / x.width)); return; }
            play(i);
        };
        root.plist = { play, el, cur: () => cur, paused: () => cur < 0 || el(cur).paused };
        root.addEventListener('click', pick);
        root.addEventListener('keydown', e => {
            if (!e.target.classList.contains('p-row')) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); }
            if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && +e.target.dataset.i === cur) { e.preventDefault(); el(cur).currentTime += e.key === 'ArrowRight' ? 5 : -5; }
        });
    }
    window.PList = { mount };
})();
