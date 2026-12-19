// album club: ideas newest first, each with one ~key and its recordings (date, stage note, ~bpm, working title), all levelled to -14 LUFS.
// The deck plays in order by default; shuffle and "most developed" (one recording per idea) are toggles.
// Filters: a year/month from the grid, a key note and/or major/minor, a tempo range. They combine, and live in the address (#2023-12, or #d=2023&n=d&m=major&t=90-120).
// A filtered idea keeps its other recordings one click away ("+ 2 more"). Rows play through PList (list.js): one thing at a time.
(function () {
    const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const PITCH = 'c c# d eb e f f# g ab a bb b'.split(' ');
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const day = d => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
    const slug = k => k.replace(' ', '-');
    const norm = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();
    const keyOrder = k => { const [p, m] = k.split(' '); return (m === 'minor') * 12 + PITCH.indexOf(p); };

    let modified = null;
    fetch(document.body.dataset.src || '/album-club/album-club.json', { cache: 'no-cache' }).then(r => { modified = r.headers.get('last-modified'); return r.json(); }).then(ideas => {
        const recs = ideas.flatMap(i => i.recordings);
        const lastRec = recs.map(r => r.date).sort().at(-1);
        // the file's own date, so adding an old recording still moves it
        const fileDay = modified && !isNaN(new Date(modified)) ? new Date(modified).toISOString().slice(0, 10) : '';
        const last = fileDay > lastRec ? fileDay : lastRec;
        const thisYear = new Date().getFullYear();

        // month grid: one row per year, a filled square for every month with a recording
        const months = {};
        recs.forEach(r => { const k = r.date.slice(0, 7); months[k] = (months[k] || 0) + 1; });
        const y0 = +recs.map(r => r.date).sort()[0].slice(0, 4);
        let grid = '';
        for (let y = thisYear; y >= y0; y--) {
            const inYear = recs.some(r => r.date.startsWith(y));
            grid += `<div class="sk-year">${inYear ? `<button type="button" class="sk-y" data-f="${y}" title="show ${y}">${y}</button>` : `<span class="sk-y">${y}</span>`}` + MONTHS.map((m, i) => {
                const k = `${y}-${String(i + 1).padStart(2, '0')}`, n = months[k] || 0;
                const label = `${m} ${y}: ${n} recording${n === 1 ? '' : 's'}`;
                return n ? `<button type="button" class="sk-m on" data-f="${k}" title="${label}" aria-label="show ${label}"></button>`
                         : `<span class="sk-m" title="${label}"></span>`;
            }).join('') + '</div>';
        }

        // key and tempo
        const keys = [...new Set(ideas.map(i => i.key))].sort((a, b) => keyOrder(a) - keyOrder(b));
        const bpms = recs.map(r => r.bpm), lo = Math.floor(Math.min(...bpms) / 5) * 5, hi = Math.ceil(Math.max(...bpms) / 5) * 5;
        const count = (n, m) => ideas.filter(i => (!n || i.key.split(' ')[0] === n) && (!m || i.key.split(' ')[1] === m)).length;
        grid += `<div class="sk-find"><label class="sk-lab" for="sk-q">find</label><input type="search" id="sk-q" placeholder="a title or working title" autocomplete="off" spellcheck="false"></div>
            <div class="sk-keys" role="group" aria-label="key note"><span class="sk-lab">key</span>${PITCH.map(n => count(n)
                ? `<button type="button" class="sk-k" data-n="${n}" title="${count(n)} idea${count(n) === 1 ? '' : 's'} in ${n}">${n}</button>`
                : `<span class="sk-k sk-none" title="nothing in ${n}">${n}</span>`).join('')}</div>
            <div class="sk-keys" role="group" aria-label="major or minor"><span class="sk-lab"></span>${['major', 'minor'].map(m =>
                `<button type="button" class="sk-k" data-m="${m}" title="${count('', m)} ideas in a ${m} key">${m}</button>`).join('')}</div>
            <div class="sk-tempo"><span class="sk-lab">tempo</span>
                <span class="sk-range"><input type="range" id="sk-t0" min="${lo}" max="${hi}" step="1" value="${lo}" aria-label="slowest bpm">
                <input type="range" id="sk-t1" min="${lo}" max="${hi}" step="1" value="${hi}" aria-label="fastest bpm"></span>
                <output id="sk-tv"></output></div>
            <div class="sk-keys sk-sort" role="group" aria-label="sort"><span class="sk-lab">sort</span>
                <button type="button" class="sk-s" data-s="date">latest</button><button type="button" class="sk-s" data-s="az">a–z</button></div>
            <p class="sk-filter" id="sk-filter" aria-live="polite"></p>`;
        const gridEl = document.getElementById('sk-grid');
        gridEl.innerHTML = grid;

        const list = document.getElementById('sk-list');
        list.innerHTML = ideas.map((idea, i) => `<li class="sk-idea" data-k="${slug(idea.key)}" data-i="${i}" data-t="${esc(idea.title)}" data-q="${esc(norm([idea.title, ...idea.recordings.map(r => r.wt || '')].join(' ')))}">
                <h3 class="sk-title">${idea.photo ? `<img class="sk-thumb" src="${esc(idea.photo)}" alt="" loading="lazy">` : ''}<span>${esc(idea.title)}</span> <button type="button" class="sk-ikey" data-k="${slug(idea.key)}" title="show everything in ${idea.key}">~${esc(idea.key)}</button>${idea.link ? ` <a class="sk-link" href="${esc(idea.link.href)}">${esc(idea.link.text)} →</a>` : ''}</h3>
                <ol class="sk-recs" id="sk-${i}"></ol>
                <button type="button" class="sk-more" hidden></button>
            </li>`).join('');
        ideas.forEach((idea, i) => {
            const ol = document.getElementById(`sk-${i}`);
            PList.mount(ol, idea.recordings.map(r => ({ date: r.date, title: r.note || '', src: r.src, seconds: r.seconds, group: r.group, offset: r.offset || 0,
                note: `~${r.bpm} bpm` + (r.wt ? ` · working title: ${r.wt}` : '') })));
            ol.querySelectorAll('.p-row').forEach((row, k) => { row.dataset.date = idea.recordings[k].date; row.dataset.bpm = idea.recordings[k].bpm; });
        });

        // filtering
        const status = document.getElementById('sk-filter'), t0 = document.getElementById('sk-t0'), t1 = document.getElementById('sk-t1'), tv = document.getElementById('sk-tv');
        const st = { d: '', n: '', m: '', t0: lo, t1: hi, s: 'date', q: '' };
        const qEl = document.getElementById('sk-q');
        const tempoOn = () => st.t0 > lo || st.t1 < hi;
        function sortList() {
            const lis = [...list.children];
            lis.sort(st.s === 'az' ? (a, b) => a.dataset.t.localeCompare(b.dataset.t) : (a, b) => a.dataset.i - b.dataset.i);
            lis.forEach(li => list.appendChild(li));
        }
        function apply(write = true) {
            let shown = 0;
            if (list.dataset.s !== st.s) { sortList(); list.dataset.s = st.s; }
            gridEl.querySelectorAll('.sk-s').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === st.s));
            document.querySelectorAll('.sk-idea').forEach(li => {
                let hit = 0, off = 0;
                const [kn, km] = li.dataset.k.split('-'); const keyOk = (!st.n || kn === st.n) && (!st.m || km === st.m) && (!st.q || li.dataset.q.includes(norm(st.q)));
                li.querySelectorAll('.p-row').forEach(row => {
                    const on = keyOk && (!st.d || row.dataset.date.startsWith(st.d)) && +row.dataset.bpm >= st.t0 && +row.dataset.bpm <= st.t1;
                    row.classList.toggle('sk-out', !on); hit += on; off += !on;
                });
                li.hidden = !hit; shown += !!hit;
                const open = li.classList.contains('open');
                li.querySelectorAll('.p-row').forEach(row => { row.hidden = row.classList.contains('sk-out') && !open; });
                const more = li.querySelector('.sk-more');
                more.hidden = !hit || !off;
                more.textContent = open ? 'show fewer' : `+ ${off} more recording${off === 1 ? '' : 's'} of this song`;
            });
            gridEl.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === st.d));
            gridEl.querySelectorAll('button.sk-k').forEach(b => b.setAttribute('aria-pressed', b.dataset.n ? b.dataset.n === st.n : b.dataset.m === st.m));
            gridEl.classList.toggle('filtering', !!st.d);
            t0.value = st.t0; t1.value = st.t1;
            tv.textContent = `${st.t0}–${st.t1} bpm`;
            const parts = [];
            if (norm(st.q)) parts.push(`“${st.q.trim()}”`);
            if (qEl.value !== st.q) qEl.value = st.q;
            if (st.d) parts.push(st.d.length === 7 ? `${MONTHS[+st.d.slice(5) - 1]} ${st.d.slice(0, 4)}` : st.d);
            if (st.n || st.m) parts.push([st.n, st.m || (st.n ? 'major or minor' : '')].filter(Boolean).join(' ') + (st.n ? '' : ' keys'));
            if (tempoOn()) parts.push(`${st.t0}–${st.t1} bpm`);
            status.innerHTML = parts.length ? `<button type="button" class="btn sk-all">× reset filters</button> showing ${parts.map(esc).join(', ')}: ${shown} idea${shown === 1 ? '' : 's'}` : '';
            if (!write) return;
            const h = !st.n && !st.m && !tempoOn() && st.s === 'date' && !st.q ? st.d : [st.q && `q=${encodeURIComponent(st.q)}`, st.d && `d=${st.d}`, st.s === 'az' && 's=az', st.n && `n=${encodeURIComponent(st.n)}`, st.m && `m=${st.m}`, tempoOn() && `t=${st.t0}-${st.t1}`].filter(Boolean).join('&');
            history.replaceState(null, '', h ? `#${h}` : location.pathname + location.search);
        }
        const closeAll = () => document.querySelectorAll('.sk-idea.open').forEach(li => li.classList.remove('open'));
        document.addEventListener('click', e => {
            if (e.target.closest('.sk-all')) { Object.assign(st, { d: '', n: '', m: '', t0: lo, t1: hi, q: '' }); closeAll(); return apply(); }
            const so = e.target.closest('.sk-s');
            if (so) { st.s = so.dataset.s; return apply(); }
            const more = e.target.closest('.sk-more');
            if (more) { more.closest('.sk-idea').classList.toggle('open'); return apply(false); }
            const f = e.target.closest('[data-f]');
            if (f) { st.d = st.d === f.dataset.f ? '' : f.dataset.f; closeAll(); return apply(); }
            const ik = e.target.closest('.sk-ikey');
            if (ik) { const [n, m] = ik.dataset.k.split('-'); const same = st.n === n && st.m === m; st.n = same ? '' : n; st.m = same ? '' : m; closeAll(); apply(); return gridEl.scrollIntoView({ behavior: 'smooth' }); }
            const k = e.target.closest('button.sk-k');
            if (k && k.dataset.n) { st.n = st.n === k.dataset.n ? '' : k.dataset.n; closeAll(); return apply(); }
            if (k && k.dataset.m) { st.m = st.m === k.dataset.m ? '' : k.dataset.m; closeAll(); return apply(); }
        });
        const onTempo = e => {
            let a = +t0.value, b = +t1.value;
            if (a > b) { if (e.target === t0) a = b; else b = a; }
            st.t0 = a; st.t1 = b; closeAll(); apply();
        };
        qEl.addEventListener('input', () => { st.q = qEl.value; closeAll(); apply(); });
        t0.addEventListener('input', onTempo); t1.addEventListener('input', onTempo);
        const fromHash = () => {
            const h = location.hash.slice(1), dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
            Object.assign(st, { d: '', n: '', m: '', t0: lo, t1: hi, s: 'date', q: '' });
            const p = /^\d{4}(-\d{2})?$/.test(h) ? { d: h } : Object.fromEntries(h.split('&').filter(Boolean).map(s => { const i = s.indexOf('='); return i < 0 ? [s, ''] : [s.slice(0, i), dec(s.slice(i + 1))]; }));
            if (p.d && gridEl.querySelector(`[data-f="${p.d}"]`)) st.d = p.d;
            if (p.n && PITCH.includes(p.n)) st.n = p.n;
            if (p.s === 'az') st.s = 'az';
            if (p.q) st.q = p.q;
            if (p.m === 'major' || p.m === 'minor') st.m = p.m;
            if (p.k && keys.some(k => slug(k) === p.k)) [st.n, st.m] = p.k.split('-');
            if (p.t && /^\d+-\d+$/.test(p.t)) { const [a, b] = p.t.split('-').map(Number); st.t0 = Math.max(lo, Math.min(a, b)); st.t1 = Math.min(hi, Math.max(a, b)); }
            closeAll(); apply(false);
        };
        window.addEventListener('hashchange', fromHash);
        fromHash();

        // the deck: one big player over whatever the filters show. Shuffle (a bag: nothing repeats until everything in view has played) or in order.
        const D = id => document.getElementById('sk-d-' + id), clock = s => { const t = Math.floor(s || 0); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
        const inView = () => [...list.querySelectorAll('.p-row')].filter(r => !r.hidden && !r.closest('.sk-idea').hidden);
        const ctl = row => row.closest('.plist').plist, audio = row => ctl(row).el(+row.dataset.i);
        // "most developed": one recording per idea. Priority: a recording marked "best": true in the json, then the newest
        // that isn't a band rehearsal (same date: the later one in the list), then the newest of all. The best one still in view plays.
        const rank = idea => idea.recordings.map((r, k) => ({ r, k })).sort((a, b) =>
            (!!b.r.best - !!a.r.best) || (/rehearsal/.test(a.r.note || '') - /rehearsal/.test(b.r.note || '')) || b.r.date.localeCompare(a.r.date) || b.k - a.k).map(x => x.k);
        const ranks = ideas.map(rank);
        list.querySelectorAll('.sk-idea').forEach(li => li.querySelector(`.p-row[data-i="${ranks[+li.dataset.i][0]}"]`).classList.add('sk-best'));
        let best = false;
        const pool = () => {
            const vis = inView(); if (!best) return vis;
            return vis.filter(row => { const li = row.closest('.sk-idea'); return ranks[+li.dataset.i].find(k => vis.includes(li.querySelector(`.p-row[data-i="${k}"]`))) === +row.dataset.i; });
        };
        const about = row => { const idea = ideas[+row.closest('.sk-idea').dataset.i]; return { idea, rec: idea.recordings[+row.dataset.i] }; };
        let now = null, upNext = null, shuffle = false, bag = [], hist = [];
        function pickNext() {
            const all = pool(), vis = all.filter(r => r !== now); if (!vis.length) return now;
            if (!shuffle) { const k = now ? all.findIndex(r => now.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) : 0; return all[k < 0 ? 0 : k]; }
            bag = bag.filter(r => vis.includes(r));
            if (!bag.length) { bag = vis.slice(); for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; } }
            return bag[0];
        }
        function start(row, remember = true) {
            if (!row) return;
            if (now && now !== row) { const a = audio(now); a.pause(); a.currentTime = 0; if (remember) hist.push(now); }
            if (now === row && !audio(row).paused) return;
            ctl(row).play(+row.dataset.i);
        }
        list.addEventListener('plist-play', e => {
            const row = e.detail.root.querySelector(`.p-row[data-i="${e.detail.i}"]`);
            if (now && now !== row && !hist.includes(now)) hist.push(now);
            now = row; bag = bag.filter(r => r !== row); upNext = pickNext(); paint(true);
        });
        list.addEventListener('plist-ended', () => { const n = upNext && pool().includes(upNext) ? upNext : pickNext(); if (n && n !== now) start(n); });
        D('play').addEventListener('click', () => {
            if (now) return ctl(now).play(+now.dataset.i);
            start(upNext && pool().includes(upNext) ? upNext : pickNext());
        });
        D('next').addEventListener('click', () => start(upNext && pool().includes(upNext) ? upNext : pickNext()));
        D('prev').addEventListener('click', () => {
            if (now && audio(now).currentTime > 3) { audio(now).currentTime = 0; return; }
            const p = hist.pop(); if (p) start(p, false);
        });
        D('shuffle').addEventListener('click', () => { shuffle = !shuffle; bag = []; upNext = pickNext(); paint(true); });
        D('best').addEventListener('click', () => { best = !best; list.classList.toggle('sk-bestmode', best); bag = []; upNext = pickNext(); paint(true); });
        D('scrub').addEventListener('input', e => { if (!now) return; const a = audio(now); if (isFinite(a.duration)) a.currentTime = e.target.value / 1000 * a.duration; });
        D('title').addEventListener('click', () => now && now.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        function paint(full) {
            const vis = pool();
            if (!upNext || upNext === now || !vis.includes(upNext)) upNext = pickNext();
            D('shuffle').setAttribute('aria-pressed', shuffle); D('best').setAttribute('aria-pressed', best);
            D('count').textContent = (best ? `${vis.length} idea${vis.length === 1 ? '' : 's'} in view, the most developed recording of each · ${shuffle ? 'shuffled' : 'in order'}`
                : `${vis.length} recording${vis.length === 1 ? '' : 's'} in view · ${shuffle ? 'shuffled' : 'in order'}`) + ` · last updated ${day(last)}`;
            const nx = upNext && upNext !== now ? about(upNext) : null;
            D('next-up').textContent = nx ? `up next: ${nx.idea.title} (${nx.rec.note || when(nx.rec.date)})` : '';
            if (!now) { const ph = nx && nx.idea.photo; if (ph && D('img').getAttribute('src') !== ph) D('img').src = ph; return; }
            const a = audio(now), d = isFinite(a.duration) ? a.duration : about(now).rec.seconds;
            if (full) {
                const { idea, rec } = about(now);
                D('title').textContent = idea.title;
                const art = D('art'), img = D('img');
                if (idea.photo && img.getAttribute('src') !== idea.photo) { art.classList.remove('drift'); img.src = idea.photo; void art.offsetWidth; art.classList.add('drift'); }
                D('sub').textContent = [rec.note, day(rec.date), idea.key && `~${idea.key}`, rec.bpm && `~${rec.bpm} bpm`, rec.wt && `working title: ${rec.wt}`].filter(Boolean).join(' · ');
            }
            D('play').textContent = a.paused ? 'play' : 'pause';
            D('art').classList.toggle('still', a.paused);
            D('cur').textContent = clock(a.currentTime); D('dur').textContent = clock(d);
            const p = d ? Math.min(1000, 1000 * a.currentTime / d) : 0;
            if (document.activeElement !== D('scrub')) D('scrub').value = p;
            D('scrub').style.setProperty('--p', p / 10 + '%');
        }
        const when = d => `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
        setInterval(() => paint(false), 250); paint(true);
        document.addEventListener('keydown', e => {
            if (e.target.closest('input, button, .p-row, textarea')) return;
            if (e.key === ' ') { e.preventDefault(); D('play').click(); }
            if (e.key === 'n') D('next').click();
            if (e.key === 'p') D('prev').click();
            if (e.key === 's') D('shuffle').click();
            if (e.key === 'm') D('best').click();
        });
    });
})();
