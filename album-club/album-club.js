// album club v2: one row per idea (newest idea first), each with its recordings as squares on one shared timeline.
// A scope sets what plays: everything (every recording), recent (ideas with a recording
// in the last 3 months), forgotten (nothing recorded for over 12 months). "most developed only" is a separate toggle that combines with
// any scope, year or filter: one recording per idea, the most developed among those the year and filters let through.
// "more filters" adds find, key and tempo. Pressing a row opens it, with all its takes stacked under it;
// squares closer than 20px merge into a numbered marker, and pressing a marker or a square opens the row with just those takes.
// A year on the timeline narrows the list and the queue to that year and zooms the timeline to months.
// With an albums.json (private, like the song list) the page opens on the album: its sleeve, its two sides in running order (a title with no
// recording holds its place) and the songs in the running; "all songs" is the list described above. One album: no shelf; more: a shelf of sleeves.
// State lives in the address (#s=forgotten&md=1&d=2024&n=d&m=minor&t=90-120&q=…), so links and the back button work.
// A recording known only by its year carries "approx": true: it sits at the middle of its year and shows just the year.
// A recording added in the last 14 days (its `added` day, not its date) is new: named in the line above the player, tagged in the list, and cued first.
// One <audio> per recording, made on first use (a <video> for a recording with `video`: it plays in place of the photo, no controls of its own). Recordings sharing a `group` are the same take: switching between them keeps your place
// (with `offset`), crossfading over 150ms, or showing "buffering" while the old one plays on until the new file is ready.
(function () {
    const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const PITCH = 'c c# d eb e f f# g ab a bb b'.split(' ');
    const STATIONS = { 'everything': 'everything', 'recent': 'recent', 'forgotten': 'forgotten' };
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const norm = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();
    const clock = s => { const t = Math.floor(s || 0); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
    const day = r => r.approx ? r.date.slice(0, 4) : `${+r.date.slice(8, 10)} ${MONTHS[+r.date.slice(5, 7) - 1]} ${r.date.slice(0, 4)}`;
    const month = r => r.approx ? r.date.slice(0, 4) : `${MONTHS[+r.date.slice(5, 7) - 1]} ${r.date.slice(0, 4)}`;
    const stage = r => r.note || 'recording';
    // where a recording sits on the timeline: its day, or the middle of its year when only the year is known
    const when = r => r.approx ? Date.UTC(+r.date.slice(0, 4), 6, 1) : Date.UTC(+r.date.slice(0, 4), +r.date.slice(5, 7) - 1, +r.date.slice(8, 10));
    const iso = d => d.toISOString().slice(0, 10);
    const monthsAgo = n => { const d = new Date(); d.setUTCMonth(d.getUTCMonth() - n); return iso(d); };
    const $ = id => document.getElementById(id);

    const load = u => fetch(u, { cache: 'no-cache' }).then(r => r.json());
    Promise.all([load(document.body.dataset.src || '/album-club/album-club.json'), load('/album-club/albums.json').catch(() => [])]).then(([ideas, albums]) => {
        // ── albums: each has two sides and a few songs in the running; a title with nothing in album club still holds its place ──
        const at = t => ideas.findIndex(i => i.title === t);
        albums.forEach(al => { al.tracks = [...al.a, ...al.b, ...al.more].map(at).filter(i => i >= 0); });
        const albumOf = ideas.map((_, i) => albums.find(al => al.tracks.includes(i)));
        const recs = ideas.flatMap(i => i.recordings);
        const firstYear = Math.min(...recs.map(r => +r.date.slice(0, 4)));
        const thisYear = new Date().getUTCFullYear();
        const years = new Set(recs.map(r => +r.date.slice(0, 4)));
        const bpms = recs.map(r => r.bpm), lo = Math.floor(Math.min(...bpms) / 5) * 5, hi = Math.ceil(Math.max(...bpms) / 5) * 5;
        // "most developed": a recording marked "best": true wins, then the newest that isn't a band rehearsal
        // (same date: the later one in the list), then the newest of all
        const ranks = ideas.map(idea => idea.recordings.map((r, k) => ({ r, k })).sort((a, b) =>
            (!!b.r.best - !!a.r.best) || (/rehearsal/.test(a.r.note || '') - /rehearsal/.test(b.r.note || '')) || b.r.date.localeCompare(a.r.date) || b.k - a.k).map(x => x.k));
        const lastDate = ideas.map(i => i.recordings.map(r => r.date).sort().pop());
        const search = ideas.map(i => norm([i.title, ...i.recordings.map(r => r.wt || '')].join(' ')));
        const id = (i, k) => `${i}:${k}`, unid = s => s.split(':').map(Number);

        // ── new: recordings added in the last 14 days, newest first. The line above the player plays each at a press ──
        const NEW_DAYS = 14, newCut = iso(new Date(Date.now() - NEW_DAYS * 864e5));
        const isNew = r => !!r.added && r.added >= newCut, newTag = '<span class="ac-new">new</span>';
        const fresh = ideas.flatMap((idea, i) => idea.recordings.map((r, k) => ({ r, i, k }))).filter(x => isNew(x.r))
            .sort((a, b) => b.r.added.localeCompare(a.r.added) || b.r.date.localeCompare(a.r.date));
        $('ac-fresh').hidden = !fresh.length;
        $('ac-fresh').innerHTML = fresh.map(({ r, i, k }) => `<li><button type="button" class="ac-fr" data-new="${id(i, k)}">${newTag}<span class="ac-fr-t">${esc(ideas[i].title)}</span><span class="ac-fr-s">${esc(stage(r))}, ${day(r)}</span>${r.changes ? `<span class="ac-fr-c">what’s changed: ${esc(r.changes)}</span>` : ''}</button></li>`).join('');

        // ── the "more filters" panel: find, key (note + major/minor), tempo ──
        const count = (n, m) => ideas.filter(i => (!n || i.key.split(' ')[0] === n) && (!m || i.key.split(' ')[1] === m)).length;
        $('ac-filters').innerHTML = `
            <label class="ac-lab" for="sk-q">find</label>
            <input type="search" id="sk-q" placeholder="a title or working title" autocomplete="off" spellcheck="false">
            <span class="ac-lab" id="ac-key-lab">key</span>
            <span class="ac-keys" role="group" aria-labelledby="ac-key-lab">${PITCH.map(n => count(n)
                ? `<button type="button" class="ac-k" data-n="${n}" aria-pressed="false">${n}</button>`
                : `<span class="ac-k ac-none">${n}</span>`).join('')}<span class="ac-none" aria-hidden="true">|</span>${['major', 'minor'].map(m =>
                `<button type="button" class="ac-k" data-m="${m}" aria-pressed="false">${m}</button>`).join('')}</span>
            <span class="ac-lab">tempo</span>
            <span class="ac-tempo"><span class="sk-range"><input type="range" id="sk-t0" min="${lo}" max="${hi}" step="1" value="${lo}" aria-label="slowest bpm">
                <input type="range" id="sk-t1" min="${lo}" max="${hi}" step="1" value="${hi}" aria-label="fastest bpm"></span>
                <output id="sk-tv"></output></span>`;
        const qEl = $('sk-q'), t0 = $('sk-t0'), t1 = $('sk-t1');

        // ── state, and the address ──
        const home = albums.length ? 'albums' : 'songs', first = albums.length ? albums[0].slug : '';
        const st = { v: home, al: first, s: 'everything', md: false, d: 0, n: '', m: '', t0: lo, t1: hi, q: '' };
        let moreOpen = false, open = null;   // open: the expanded row, { i, only: null (all its takes) or [k…] (a marker's or a square's) }
        const album = () => st.v === 'albums' ? albums.find(a => a.slug === st.al) : null;
        const slugOf = i => norm(ideas[i].title).replace(/ /g, '-');
        const tempoOn = () => st.t0 > lo || st.t1 < hi;
        // the open year, and within it the open month (a recording known only by its year has no month)
        const inPeriod = r => (!st.d || +r.date.slice(0, 4) === st.d) && (!st.mo || (!r.approx && +r.date.slice(5, 7) === st.mo));
        const monthsWith = new Set(ideas.flatMap(idea => idea.recordings.filter(r => !r.approx).map(r => `${+r.date.slice(0, 4)}-${+r.date.slice(5, 7)}`)));
        const filtered = () => st.s !== 'everything' || st.md || st.d || st.q || st.n || st.m || tempoOn();
        const hashOf = () => (st.v === 'albums' ? [(st.al !== first || open) && `a=${st.al}`, open && `o=${slugOf(open.i)}`] : [home === 'albums' && 'v=songs', st.s !== 'everything' && `s=${st.s}`, st.md && 'md=1', open && `o=${slugOf(open.i)}`, st.d && `d=${st.d}${st.mo ? '-' + String(st.mo).padStart(2, '0') : ''}`, st.q && `q=${encodeURIComponent(st.q)}`,
            st.n && `n=${encodeURIComponent(st.n)}`, st.m && `m=${st.m}`, tempoOn() && `t=${st.t0}-${st.t1}`]).filter(Boolean).join('&');
        function commit(push) {
            const h = hashOf(), url = h ? `#${h}` : location.pathname + location.search;
            if (('#' + h) !== (location.hash || '#')) history[push ? 'pushState' : 'replaceState'](null, '', url);
            render();
        }
        function fromHash() {
            const h = location.hash.slice(1), dec = v => { try { return decodeURIComponent(v); } catch { return v; } };
            Object.assign(st, { s: 'everything', md: false, d: 0, mo: 0, n: '', m: '', t0: lo, t1: hi, q: '' });
            // v1 links: #2023 or #2023-12 (a year or a month): open that year
            const p = /^\d{4}(-\d{2})?$/.test(h) ? { d: h } : Object.fromEntries(h.split('&').filter(Boolean).map(s => { const i = s.indexOf('='); return i < 0 ? [s, ''] : [s.slice(0, i), dec(s.slice(i + 1))]; }));
            // a link with song filters or an open song but no album (every link from before albums) belongs to the song list
            st.v = home === 'songs' || p.v === 'songs' || (!p.a && ['s', 'md', 'd', 'q', 'n', 'm', 'k', 't', 'o'].some(x => x in p)) ? 'songs' : 'albums';
            st.al = albums.some(a => a.slug === p.a) ? p.a : first;
            if (STATIONS[p.s]) st.s = p.s;
            if (p.md === '1' || p.s === 'most-developed') st.md = true;   // old links: #s=most-developed = everything + most developed only
            if (p.d && years.has(+p.d.slice(0, 4))) { st.d = +p.d.slice(0, 4); const mo = +p.d.slice(5, 7); if (mo >= 1 && mo <= 12 && monthsWith.has(`${st.d}-${mo}`)) st.mo = mo; }
            if (p.q) st.q = p.q;
            if (p.n && PITCH.includes(p.n)) st.n = p.n;
            if (p.m === 'major' || p.m === 'minor') st.m = p.m;
            if (p.k) { const [n, m] = p.k.split('-'); if (PITCH.includes(n)) st.n = n; if (m === 'major' || m === 'minor') st.m = m; }
            if (p.t && /^\d+-\d+$/.test(p.t)) { const [a, b] = p.t.split('-').map(Number); st.t0 = Math.max(lo, Math.min(a, b)); st.t1 = Math.min(hi, Math.max(a, b)); }
            if (st.q || st.n || st.m || tempoOn()) moreOpen = true;
            const oi = p.o ? ideas.findIndex((_, i) => slugOf(i) === p.o) : -1;
            open = oi >= 0 ? { i: oi, only: open && open.i === oi ? open.only : null } : null;
            if (p.s === 'most-developed') history.replaceState(null, '', '#' + hashOf());
            render();
        }

        // ── what the station and filters let through ──
        let view = null;
        function compute() {
            const recentCut = monthsAgo(3), forgotCut = monthsAgo(12);
            const A = st.mo ? Date.UTC(st.d, st.mo - 1, 1) : Date.UTC(st.d || firstYear, 0, 1), B = st.mo ? Date.UTC(st.d, st.mo, 1) : Date.UTC(st.d ? st.d + 1 : thisYear + 1, 0, 1);
            const recOk = r => r.bpm >= st.t0 && r.bpm <= st.t1 && inPeriod(r);
            const ideaOk = (idea, i) => {
                const [kn, km] = idea.key.split(' ');
                if ((st.n && kn !== st.n) || (st.m && km !== st.m) || (norm(st.q) && !search[i].includes(norm(st.q)))) return false;
                if (st.s === 'recent') return lastDate[i] >= recentCut;
                if (st.s === 'forgotten') return lastDate[i] < forgotCut;
                return true;
            };
            const rows = [], queue = [], al = album();
            if (al) {   // an album: its songs in running order, the most developed take of each
                al.tracks.forEach(i => { const best = ranks[i][0]; rows.push({ i, best, ok: ideas[i].recordings.map(() => true) }); queue.push(id(i, best)); });
                return { A, B, rows, queue };
            }
            ideas.forEach((idea, i) => {
                if (!ideaOk(idea, i)) return;
                const ok = idea.recordings.map(recOk);
                if (!ok.some(Boolean)) return;
                const best = ranks[i].find(k => ok[k]);
                rows.push({ i, ok, best });
                if (st.md) queue.push(id(i, best));
                else idea.recordings.forEach((r, k) => ok[k] && queue.push(id(i, k)));
            });
            return { A, B, rows, queue };
        }
        const pct = t => ((Math.min(Math.max(t, view.A), view.B) - view.A) / (view.B - view.A) * 100).toFixed(3) + '%';

        // ── drawing: the stations, the timeline header, the rows ──
        const list = $('sk-list'), axis = $('ac-axis');
        function render() {
            view = compute();
            const al = album(), root = al ? $('al-panel') : list;
            document.querySelectorAll('.al-v').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === st.v));
            $('al-albums').hidden = st.v !== 'albums';
            $('ac-stations').hidden = st.v === 'albums'; axis.hidden = !!al; list.hidden = !!al;
            document.querySelectorAll('.ac-st[data-s]').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === st.s));
            $('ac-md').setAttribute('aria-pressed', st.md);
            $('ac-more').setAttribute('aria-expanded', moreOpen);
            const nf = [st.q, st.n, st.m, tempoOn()].filter(Boolean).length;
            $('ac-more').textContent = nf ? `more filters (${nf})` : 'more filters';
            $('ac-clear').classList.toggle('off', !filtered());
            $('ac-filters').hidden = !moreOpen || st.v === 'albums';
            document.querySelectorAll('.ac-k').forEach(b => b.dataset.n ? b.setAttribute('aria-pressed', b.dataset.n === st.n) : b.dataset.m && b.setAttribute('aria-pressed', b.dataset.m === st.m));
            if (qEl.value !== st.q) qEl.value = st.q;
            t0.value = st.t0; t1.value = st.t1; $('sk-tv').textContent = `${st.t0}–${st.t1} bpm`;

            // the timeline header: a tick per year from the first recording's to this one (it grows by itself);
            // label every year up to 8 years, every 2nd up to 16, every 5th beyond. Zoomed: a tick per month.
            let ticks = '';
            if (st.mo) {
                ticks = [1, 8, 15, 22, 29].map(d => `<span class="ac-tick" style="left:${pct(Date.UTC(st.d, st.mo - 1, d))}"><span class="ac-tl">${d === 1 ? `1 ${MONTHS[st.mo - 1]} ${st.d}` : d}</span></span>`).join('');
            } else if (st.d) {
                // each month with recordings is a button over its stretch of the timeline: press it to see that month
                ticks = MONTHS.map((m, k) => (monthsWith.has(`${st.d}-${k + 1}`) ? `<button type="button" class="ac-mo" data-mo="${k + 1}" style="left:${pct(Date.UTC(st.d, k, 1))};width:calc(${pct(Date.UTC(st.d, k + 1, 1))} - ${pct(Date.UTC(st.d, k, 1))})" aria-label="show ${m} ${st.d} only"></button>` : '')
                    + `<span class="ac-tick" style="left:${pct(Date.UTC(st.d, k, 1))}">${k === 0 ? `<span class="ac-tl">jan ${st.d}</span>` : k % 3 === 0 ? `<span class="ac-tl">${m}</span>` : ''}</span>`).join('');
            } else {
                const n = thisYear - firstYear + 1, step = n <= 8 ? 1 : n <= 16 ? 2 : 5;
                for (let y = firstYear; y <= thisYear; y++) {
                    const lab = (y - firstYear) % step === 0;
                    ticks += `<span class="ac-tick" style="left:${pct(Date.UTC(y, 0, 1))}">${!lab ? '' : years.has(y)
                        ? `<button type="button" class="ac-yr ac-tl" data-y="${y}" aria-pressed="false" aria-label="show ${y} only">${y}</button>` : `<span class="ac-tl">${y}</span>`}</span>`;
                }
            }
            axis.innerHTML = `<span class="ac-axis-text">${st.d ? `<button type="button" class="ac-all">← ${st.mo ? st.d : 'all years'}</button>` : ''}</span><span class="ac-track${st.d && !st.mo ? ' ac-months' : ''}">${ticks}</span>`;

            const most = st.md;
            // squares closer than their 20px hit area merge into one numbered marker; the scale changes with zoom and width, so this runs every render
            const W = axis.querySelector('.ac-track').clientWidth || 1, HIT = 20;
            const span = rs => { const f = month(rs[0].r), l = month(rs[rs.length - 1].r);
                if (f === l) return f;
                const [fm, fy] = f.split(' '), [lm, ly] = l.split(' ');
                return fy === ly && fm && lm && ly ? `${fm}–${lm} ${ly}` : `${f}–${l}`; };
            const focused = document.activeElement && $('al-panel').parentNode.parentNode.contains(document.activeElement) && document.activeElement !== document.body ? document.activeElement : null;
            const refocus = focused && (focused.dataset.o ? `.ac-title[data-o="${focused.dataset.o}"]` : focused.dataset.all ? `[data-all="${focused.dataset.all}"]` : focused.dataset.cl ? `[data-cl="${focused.dataset.cl}"]` : focused.dataset.r ? `.${focused.classList[0]}[data-r="${focused.dataset.r}"]` : focused.dataset.takes ? `[data-takes="${focused.dataset.takes}"]` : focused.dataset.al ? `[data-al="${focused.dataset.al}"]` : null);
            if (st.v === 'albums') drawAlbums(al);
            if (open && !view.rows.some(r => r.i === open.i)) { open = null; const h = hashOf(); history.replaceState(null, '', h ? `#${h}` : location.pathname + location.search); }
            list.innerHTML = al ? '' : view.rows.map(({ i, ok, best }) => {
                const idea = ideas[i], recs = idea.recordings;
                const inSpan = recs.map((r, k) => ({ r, k })).filter(({ r }) => inPeriod(r)).sort((p, q) => when(p.r) - when(q.r) || p.k - q.k);
                const ts = inSpan.map(({ r }) => when(r)), a = Math.min(...ts), z = Math.max(...ts);
                const playing = cur && cur[0] === i;
                const isOn = k => playing && cur[1] === k, isDim = k => (most && k !== best) || !ok[k];
                const groups = [];
                inSpan.forEach(m => { const px = (when(m.r) - view.A) / (view.B - view.A) * W, g = groups[groups.length - 1];
                    if (g && px - g.last < HIT) { g.m.push(m); g.last = px; } else groups.push({ m: [m], last: px }); });
                const isOpen = open && open.i === i, same = ks => isOpen && open.only && open.only.join() === ks.join();
                const marks = groups.map(({ m }) => {
                    const t = m.reduce((sum, x) => sum + when(x.r), 0) / m.length;
                    if (m.length === 1) {
                        const { r, k } = m[0];
                        const cls = ['ac-mk', k === best ? 'best' : '', isDim(k) ? 'dim' : '', isOn(k) ? 'on' : ''].filter(Boolean).join(' ');
                        return `<button type="button" class="${cls}${same([k]) ? ' open' : ''}" style="left:${pct(when(r))}" data-r="${id(i, k)}" aria-label="play ${esc(idea.title)}: ${esc(stage(r))}, ${day(r)}"${isOn(k) ? ' aria-current="true"' : ''}><span class="ac-sq"></span></button>`;
                    }
                    const ks = m.map(x => x.k), key = `${i}:${ks.join(',')}`, isMine = same(ks), when2 = span(m);
                    const cls = ['ac-mk', 'ac-cl', m.some(x => x.k === best) ? 'best' : '', m.every(x => isDim(x.k)) ? 'dim' : '', m.some(x => isOn(x.k)) ? 'on' : '', isMine ? 'open' : ''].filter(Boolean).join(' ');
                    return `<button type="button" class="${cls}" style="left:${pct(t)}" data-cl="${key}" aria-expanded="${isMine}" aria-controls="ac-stack-${i}" aria-label="${esc(idea.title)}: ${m.length} recordings, ${when2}, show"><span class="ac-sq">${m.length}</span></button>`;
                }).join('');
                const top = recs[ranks[i][0]];
                // the expanded row: every take, oldest first (or only a marker's or a square's), each a 44px button that plays it
                let stack = '';
                if (isOpen) {
                    const all = recs.map((r, k) => ({ r, k })).sort((p, q) => when(p.r) - when(q.r) || p.k - q.k);
                    const takes = open.only ? all.filter(x => open.only.includes(x.k)) : all;
                    stack = `<ol class="ac-stack" id="ac-stack-${i}">${takes.map(({ r, k }) => `<li><button type="button" class="ac-pick${isDim(k) ? ' dim' : ''}" data-r="${id(i, k)}"${isOn(k) ? ' aria-current="true"' : ''}><span>${esc(stage(r))}, ${day(r)} · ${clock(r.seconds)}${k === best ? ' <span class="ac-md-note">most developed</span>' : ''}${isNew(r) ? ' ' + newTag : ''}${r.changes ? `<span class="ac-chg">what’s changed: ${esc(r.changes)}</span>` : ''}</span></button></li>`).join('')}${
                        open.only && takes.length < all.length ? `<li><button type="button" class="ac-pick ac-showall" data-all="${i}">show all ${all.length} takes</button></li>` : ''}</ol>`;
                }
                return `<li class="ac-idea${playing ? ' now' : ''}${isOpen ? ' open' : ''}" data-i="${i}">
                    ${idea.photo ? `<img class="ac-thumb" src="${esc(idea.photo)}" alt="" loading="lazy">` : '<span class="ac-thumb"></span>'}
                    <span class="ac-text">
                        <button type="button" class="ac-title" data-o="${i}" aria-expanded="${!!isOpen}" aria-controls="ac-stack-${i}">${esc(idea.title)}${recs.some(isNew) ? ' ' + newTag : ''}</button>
                        <span class="ac-sub"><button type="button" class="ac-ikey" data-k="${esc(idea.key)}" aria-label="show ideas in ${esc(idea.key)}">~${esc(idea.key)}</button>, ~${top.bpm} bpm${st.v === 'songs' && albumOf[i] ? `<br><button type="button" class="al-link" data-al="${albumOf[i].slug}" aria-label="show the album ${esc(albumOf[i].title)}">${esc(albumOf[i].title)}</button>` : ''}</span>
                    </span>
                    <span class="ac-track"><span class="ac-line" style="left:${pct(a)};width:calc(${pct(z)} - ${pct(a)})"></span>${marks}</span>
                    ${stack}
                </li>`;
            }).join('');
            if (refocus) { const f = document.querySelector(refocus); f && f.focus({ preventScroll: true }); }
            $('ac-empty').hidden = view.rows.length > 0;
            bag = bag.filter(x => view.queue.includes(x));
            document.querySelectorAll('.ac-fr').forEach(b => cur && b.dataset.new === id(...cur) ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
            // nothing playing yet (or paused on something the station no longer holds): cue the newest addition when the page opens, else the station's first recording
            if ((!cur || (audio.paused && !view.queue.includes(id(...cur)))) && view.queue.length && !audio.currentTime) {
                const first = !cur && fresh.map(x => id(x.i, x.k)).find(x => view.queue.includes(x));
                cue(unid(first || view.queue[0]));
            }
            paint(true);
        }

        // ── the shelf of sleeves, and the open album: sleeve, side a, side b, in the running ──
        $('al-view').hidden = !albums.length;
        if (albums.length === 1) document.querySelector('.al-v[data-v="albums"]').textContent = albums[0].title;   // one album: the switch names it, and there's no shelf
        $('al-shelf').hidden = albums.length < 2;
        const here = al => [...al.a, ...al.b].filter(t => at(t) >= 0).length;
        function drawAlbums(al) {
            $('al-shelf').innerHTML = albums.map(x => {
                const n = x.a.length + x.b.length, on = cur && x.tracks.includes(cur[0]);
                return `<li><button type="button" class="al-card" data-al="${x.slug}" aria-pressed="${st.al === x.slug}">
                    <img src="${x.sleeve}" alt=""><span class="al-t">${esc(x.title)}</span><span class="al-n">${n ? `${here(x)} of ${n}` : 'no songs yet'}${on ? `, ${audio.paused ? 'cued' : 'playing'}` : ''}</span></button></li>`;
            }).join('');
            let n = 0;
            const row = (t, numbered) => {
                const i = at(t), num = numbered ? String(++n).padStart(2, '0') : '';
                if (i < 0) return `<li class="al-tr gone"><span class="al-num">${num}</span><span class="al-b"><span class="al-tt">${esc(t)}</span><span class="al-s">nothing in album club yet</span></span></li>`;
                const recs = ideas[i].recordings, k = ranks[i][0], r = recs[k], mine = cur && cur[0] === i, isOpen = open && open.i === i;
                const takes = recs.map((r, k) => ({ r, k })).sort((p, q) => when(p.r) - when(q.r) || p.k - q.k);
                return `<li class="al-tr${mine ? ' now' : ''}"><span class="al-num">${num}</span>
                    <button type="button" class="al-b" data-r="${id(i, k)}"${mine ? ' aria-current="true"' : ''}><span class="al-tt">${esc(t)}${recs.some(isNew) ? ' ' + newTag : ''}</span><span class="al-s">${esc(stage(r))}, ${day(r)}</span></button>
                    ${recs.length > 1 ? `<button type="button" class="al-takes" data-takes="${i}" aria-expanded="${!!isOpen}">${recs.length} takes</button>` : ''}
                    <span class="al-time">${clock(r.seconds)}</span>
                    ${isOpen ? `<ol class="ac-stack">${takes.map(({ r, k: q }) => `<li><button type="button" class="ac-pick" data-r="${id(i, q)}"${mine && cur[1] === q ? ' aria-current="true"' : ''}><span>${esc(stage(r))}, ${day(r)} · ${clock(r.seconds)}${q === k ? ' <span class="ac-md-note">most developed</span>' : ''}${isNew(r) ? ' ' + newTag : ''}${r.changes ? `<span class="ac-chg">what’s changed: ${esc(r.changes)}</span>` : ''}</span></button></li>`).join('')}</ol>` : ''}</li>`;
            };
            const secs = l => l.map(at).filter(i => i >= 0).reduce((s, i) => s + ideas[i].recordings[ranks[i][0]].seconds, 0);
            const side = (name, l) => l.length ? `<h4 class="al-side"><span>${name}</span><span>${clock(secs(l))}</span></h4><ol class="al-list">${l.map(t => row(t, true)).join('')}</ol>` : '';
            const total = al.a.length + al.b.length, playing = cur && al.tracks.includes(cur[0]) && !audio.paused;
            $('al-panel').innerHTML = `<div class="al-left"><img class="al-sleeve${al.art ? ' has-art' : ''}" src="${al.sleeve}" alt="${esc(al.title)}, front of the sleeve">
                    <h3 class="al-title">${esc(al.title)}</h3>
                    <p class="al-s">${total ? `${here(al)} of ${total} songs so far, ${clock(secs([...al.a, ...al.b]))}` : 'a sleeve waiting for its songs'}</p>
                    ${al.tracks.length ? `<button type="button" class="btn" id="al-play">${playing ? 'pause' : 'play the album'}</button>` : ''}
                    ${al.art ? '<button type="button" class="btn" id="al-art">view the artwork</button>' : ''}</div>
                <div class="al-right">${side('side a', al.a)}${side('side b', al.b)}${al.more.length ? `<h4 class="al-side"><span>in the running</span></h4><ol class="al-list">${al.more.map(t => row(t, false)).join('')}</ol>` : ''}</div>`;
        }

        // ── the artwork: every face of the open album, full screen. Names or ←/→ or a swipe to move, press the picture to zoom, esc or close to leave ──
        function artwork(al) {
            const d = document.createElement('dialog'), art = al.art; let n = 0, x0 = null;
            d.className = 'al-dlg';
            d.innerHTML = `<div class="al-dlg-view"><button type="button" class="al-zoom"><img alt=""></button></div>
                <p class="al-dlg-cap" aria-live="polite"></p>
                <div class="al-dlg-nav">${art.map((a, k) => `<button type="button" data-face="${k}">${esc(a.name)}</button>`).join('')}<button type="button" class="al-dlg-x">close</button></div>`;
            const view = d.querySelector('.al-dlg-view'), zoom = d.querySelector('.al-zoom'), img = d.querySelector('img');
            const setZoom = (on, e) => {
                const r = img.getBoundingClientRect(), k = Math.min(r.width / (img.naturalWidth || 1), r.height / (img.naturalHeight || 1)), w = img.naturalWidth * k, h = img.naturalHeight * k;
                // where on the picture it was pressed (0–1), so that spot stays in view; from the keyboard, the top left
                const fx = e && e.detail ? Math.min(1, Math.max(0, (e.clientX - r.left - (r.width - w) / 2) / w)) : 0, fy = e && e.detail ? Math.min(1, Math.max(0, (e.clientY - r.top - (r.height - h) / 2) / h)) : 0;
                d.classList.toggle('zoomed', on); zoom.setAttribute('aria-label', on ? 'zoom out' : 'zoom in');
                if (on) view.scrollTo(fx * img.offsetWidth - view.clientWidth / 2, fy * img.offsetHeight - view.clientHeight / 2);
            };
            const show = k => {
                n = (k + art.length) % art.length; setZoom(false);
                img.src = art[n].src; img.alt = `${al.title}: ${art[n].name}`;
                d.setAttribute('aria-label', `${al.title}, artwork`);
                d.querySelector('.al-dlg-cap').textContent = `${art[n].name}${art[n].note ? `: ${art[n].note}` : ''}`;
                d.querySelectorAll('[data-face]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.face === n));
                new Image().src = art[(n + 1) % art.length].src;
            };
            d.addEventListener('click', e => {
                e.stopPropagation();
                const b = e.target.closest('[data-face]');
                if (b) show(+b.dataset.face); else if (e.target.closest('.al-dlg-x')) leave(); else if (e.target.closest('.al-zoom')) setZoom(!d.classList.contains('zoomed'), e);
            });
            d.addEventListener('keydown', e => {   // the arrows belong to the pictures here, not the player
                if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
                if (e.metaKey || e.ctrlKey || e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
                e.preventDefault(); show(n + (e.key === 'ArrowRight' ? 1 : -1)); d.querySelector(`[data-face="${n}"]`).focus();
            });
            view.addEventListener('touchstart', e => { x0 = e.touches.length === 1 && !d.classList.contains('zoomed') && !(window.visualViewport && visualViewport.scale > 1.05) ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
            view.addEventListener('touchend', e => { if (!x0) return; const t = e.changedTouches[0], dx = t.clientX - x0[0], dy = t.clientY - x0[1]; x0 = null; if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) show(n + (dx < 0 ? 1 : -1)); }, { passive: true });
            const leave = () => { if (!d.isConnected) return; if (d.open) d.close(); d.remove(); document.documentElement.classList.remove('al-still'); const b = $('al-art'); b && b.focus({ preventScroll: true }); };
            d.addEventListener('cancel', e => { e.preventDefault(); leave(); });   // esc, or a phone's back gesture
            d.addEventListener('close', leave);
            document.body.append(d); document.documentElement.classList.add('al-still'); d.showModal(); show(0); d.querySelector('[data-face]').focus();
        }

        // ── the player: one <audio> per recording, made on first use; `audio` is the one sounding ──
        const VOL = (() => { const a = document.createElement('audio'); a.volume = 0.5; return a.volume === 0.5; })();   // iOS can't set volume: no crossfade there
        const recOf = s => { const [i, k] = unid(s); return ideas[i].recordings[k]; };
        // recordings sharing a `group` are the same take; `offset` is how much later the music starts in that file
        const partners = rid => { const g = recOf(rid).group; return !g ? [] : ideas.flatMap((idea, i) => idea.recordings.map((r, k) => r.group === g ? id(i, k) : null)).filter(x => x && x !== rid); };
        const aligned = (from, to, t) => Math.max(0, t - (recOf(from).offset || 0) + (recOf(to).offset || 0));
        const has = (a, t, ahead) => { for (let j = 0; j < a.buffered.length; j++) if (a.buffered.start(j) <= t + 0.05 && a.buffered.end(j) >= Math.min(t + ahead, (a.duration || 1e9) - 0.1)) return true; return false; };
        const els = new Map();
        function el(rid) {
            if (els.has(rid)) return els.get(rid);
            const r = recOf(rid), a = r.video ? document.createElement('video') : new Audio();
            if (r.video) { a.playsInline = true; a.setAttribute('playsinline', ''); a.setAttribute('aria-label', 'video of this recording'); a.addEventListener('click', () => toggle()); }
            a.preload = 'metadata'; a.src = r.video || r.src;
            ['play', 'pause', 'loadedmetadata', 'waiting', 'playing'].forEach(e => a.addEventListener(e, () => paint(false)));
            a.addEventListener('ended', () => { if (a === audio && !pending) next(); });
            els.set(rid, a); return a;
        }
        let audio = new Audio(), audioId = null, pending = null, fading = null;
        let cur = null, shuffle = false, bag = [], hist = [];
        const D = k => $('sk-d-' + k);
        function cue(ik, play = false) {
            const rid = id(...ik), was = cur ? id(...cur) : null;
            if (was === rid && !pending) { if (play && audio.paused) audio.play().catch(() => {}); return render(); }
            if (was && was !== rid) { hist.push(was); if (hist.length > 200) hist.shift(); }
            cur = ik; bag = bag.filter(x => x !== rid); pending = null;
            const old = audio, oldId = audioId, a = el(rid);
            const same = oldId && oldId !== rid && !old.paused && recOf(rid).group && recOf(rid).group === recOf(oldId).group;
            if (!same) {
                if (old !== a) old.pause();
                if (fading && fading !== a) { fading.pause(); fading.volume = 1; } fading = null;
                audio = a; audioId = rid; a.volume = 1;
                if (old !== a && a.currentTime) a.currentTime = 0;
                if (play) a.play().catch(() => {});
                return render();
            }
            // the same take: the old one keeps playing until the new file has audio at the matching moment, then a 150ms crossfade
            pending = rid; a.preload = 'auto';
            const target = () => aligned(oldId, rid, old.currentTime), t0 = performance.now();
            const swap = () => {
                if (pending !== rid) return; pending = null;
                a.currentTime = target(); audio = a; audioId = rid;
                if (old.paused) { a.volume = 1; return paint(false); }
                fading = old; a.volume = VOL ? 0 : 1;
                a.play().then(() => {
                    if (!VOL) { old.pause(); fading = null; return paint(false); }
                    const s0 = performance.now();
                    const f = n => { const k = Math.min(1, (n - s0) / 150); a.volume = k; old.volume = 1 - k;
                        if (k < 1) requestAnimationFrame(f); else { old.pause(); old.volume = 1; fading = null; paint(false); } };
                    requestAnimationFrame(f);
                }, () => { fading = null; old.pause(); });
            };
            render();
            if (has(a, target(), 1.5)) return swap();
            let lead = 0.4;   // aim a little ahead; double it each time the playing version catches up
            a.currentTime = target() + lead;
            const wait = () => {
                if (pending !== rid) return;
                const t = target();
                if (has(a, t, 1) || performance.now() - t0 > 8000) return swap();
                if (a.currentTime < t && !a.seeking) a.currentTime = t + (lead = Math.min(lead * 2, 6));
                setTimeout(wait, 120);
            };
            wait();
        }
        // while a grouped recording plays, its partners load quietly at the matching moment, so a switch can crossfade at once
        setInterval(() => {
            if (!audioId || audio.paused || pending) return;
            partners(audioId).forEach(p => {
                const pa = el(p), t = aligned(audioId, p, audio.currentTime);
                pa.preload = 'auto';
                if (!pa.seeking && Math.abs(pa.currentTime - t) > 4) pa.currentTime = t;
            });
        }, 1000);
        const pos = () => !cur ? -1 : album() ? view.rows.findIndex(r => r.i === cur[0]) : view.queue.indexOf(id(...cur));   // on an album, any take of a song holds its place
        function upNext() {
            const q = view.queue; if (!q.length) return null;
            if (!shuffle) { const p = pos(); return q[(p + 1) % q.length]; }
            const pool = q.filter(x => !cur || x !== id(...cur)); if (!pool.length) return q[0];
            if (!bag.length) { bag = pool.slice(); for (let j = bag.length - 1; j > 0; j--) { const r = Math.floor(Math.random() * (j + 1)); [bag[j], bag[r]] = [bag[r], bag[j]]; } }
            return bag[0];
        }
        const next = () => { const n = upNext(); if (n) cue(unid(n), true); };
        function prev() {
            if (audio.currentTime > 3) { audio.currentTime = 0; return; }
            const h = hist.pop() || (pos() > 0 ? view.queue[pos() - 1] : null);
            if (h) { cue(unid(h), true); hist.pop(); }
        }
        // ↓ / ↑: the next or previous song in the list as shown, its best take, and the row brought into view
        function step(d) {
            const rows = view.rows; if (!rows.length) return;
            const at = cur ? rows.findIndex(r => r.i === cur[0]) : -1;
            const to = at < 0 ? (d > 0 ? 0 : rows.length - 1) : at + d;
            if (to < 0 || to >= rows.length) return;
            cue([rows[to].i, rows[to].best], true);
            const li = document.querySelector(album() ? '.al-tr.now' : `.ac-idea[data-i="${rows[to].i}"]`);
            if (li) li.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
        const toggle = () => { if (!cur) return next(); if (!audioId) return cue(cur, true); audio.paused ? audio.play().catch(() => {}) : audio.pause(); };
        const seek = t => { if (isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration - 0.1, t)); };

        function paint(full) {
            const q = view.queue, p = pos(), name = st.v === 'albums' ? album().title : STATIONS[st.s] + (st.md ? ', most developed only' : '') + (st.d ? ` in ${st.mo ? MONTHS[st.mo - 1] + ' ' : ''}${st.d}` : '');
            const onAl = cur && album(), tt = onAl ? ideas[cur[0]].title : '', tn = onAl ? [...onAl.a, ...onAl.b].indexOf(tt) : -1;
            D('count').textContent = onAl && p < 0 ? 'from all songs' : onAl ? `${name}: ${tn < 0 ? 'in the running' : `side ${tn < onAl.a.length ? 'a' : 'b'}, ${String(tn + 1).padStart(2, '0')}`}` : `${name}: ${p >= 0 ? p + 1 : '–'} of ${q.length}`;
            D('shuffle').setAttribute('aria-pressed', shuffle);
            const n = upNext(), nx = n && (!cur || n !== id(...cur)) ? unid(n) : null;
            D('next-up').textContent = nx ? `next: ${ideas[nx[0]].title}, ${stage(ideas[nx[0]].recordings[nx[1]])}` : '';
            const playLabel = audio.paused ? 'play' : 'pause';
            D('play').textContent = playLabel; if ($('al-play')) $('al-play').textContent = cur && album() && album().tracks.includes(cur[0]) && !audio.paused ? 'pause' : 'play the album'; $('ac-bar-play').textContent = playLabel;
            if (!cur) return;
            const idea = ideas[cur[0]], r = idea.recordings[cur[1]];
            if (full) {
                D('title').textContent = idea.title; $('ac-bar-title').textContent = idea.title;
                const art = D('art'), img = D('img');
                if (img.getAttribute('src') !== (idea.photo || null)) {
                    art.classList.remove('drift');
                    if (idea.photo) { img.src = idea.photo; $('ac-bar-img').src = idea.photo; } else { img.removeAttribute('src'); $('ac-bar-img').removeAttribute('src'); }
                    void art.offsetWidth; art.classList.add('drift');
                }
                // a video recording shows itself in place of the photo
                const vid = r.video ? el(id(...cur)) : null;
                art.querySelectorAll('video').forEach(v => v !== vid && v.remove());
                if (vid && vid.parentNode !== art) art.append(vid);
                art.classList.toggle('has-video', !!vid); $('sk-deck').classList.toggle('has-video', !!vid);
                D('sub').innerHTML = `${esc(stage(r))}, ${day(r)}<br>~${r.bpm} bpm, ~${esc(idea.key)}${r.wt ? `, working title: ${esc(r.wt)}` : ''}${idea.link ? ` · <a href="${esc(idea.link.href)}">${esc(idea.link.text)}</a>` : ''} · <a href="${esc(r.src)}" download>mp3</a>${r.video ? ` · <a href="${esc(r.video)}" download>mp4</a>` : ''}`;
            }
            D('art').classList.toggle('still', audio.paused);
            const d = isFinite(audio.duration) ? audio.duration : r.seconds, t = audio.currentTime || 0;
            D('cur').textContent = pending ? 'buffering' : clock(t); D('dur').textContent = clock(d);
            const pr = d ? Math.min(1000, 1000 * t / d) : 0;
            // the deck's scrubber and the mini bar's move together; the one being dragged is left alone
            [D('scrub'), $('ac-bar-scrub')].forEach(s => { if (document.activeElement !== s) s.value = pr; s.style.setProperty('--p', pr / 10 + '%'); });
            $('ac-bar-sub').textContent = `${stage(r)}, ${day(r)} · ${pending ? 'buffering' : clock(t)}`;
            lockScreen(idea, r, d, t);
        }
        setInterval(() => paint(false), 250);

        // ── lock screen and media keys (as rad.io): the idea's photo, its title, the stage and date ──
        // var, not const: paint() can run before this line during setup, and must then just skip
        var MS = 'mediaSession' in navigator ? navigator.mediaSession : null, msId = null, msKey = '', msAt = 0;
        function lockScreen(idea, r, d, t) {
            if (!MS) return;
            const rid = id(...cur);
            if (rid !== msId && typeof MediaMetadata === 'function') {
                msId = rid;
                const src = idea.photo ? new URL(idea.photo, location.href).href : new URL('/apple-touch-icon.png', location.href).href;
                const type = /\.png$/i.test(src) ? 'image/png' : 'image/jpeg';
                MS.metadata = new MediaMetadata({ title: idea.title, artist: 'rad.typo', album: `album club · ${stage(r)}, ${day(r)}`,
                    artwork: [96, 128, 256, 512].map(n => ({ src, sizes: `${n}x${n}`, type })) });
            }
            MS.playbackState = audio.paused ? 'paused' : 'playing';
            // the lock screen's progress bar: refresh on any change, otherwise every few seconds
            const key = `${rid}|${audio.paused}|${Math.round(d)}`, now = performance.now();
            if (MS.setPositionState && isFinite(d) && d > 0 && (key !== msKey || now - msAt > 5000)) {
                msKey = key; msAt = now;
                try { MS.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: audio.playbackRate || 1 }); } catch (e) {}
            }
        }
        if (MS) {
            const h = { play: toggle, pause: () => audio.pause(), nexttrack: next, previoustrack: prev,
                seekbackward: e => seek(audio.currentTime - (e.seekOffset || 10)), seekforward: e => seek(audio.currentTime + (e.seekOffset || 10)),
                seekto: e => { seek(e.seekTime); msKey = ''; } };
            for (const [a, f] of Object.entries(h)) try { MS.setActionHandler(a, f); } catch (e) {}
        }

        // ── the mini bar: shown while the deck is scrolled out of view ──
        const bar = $('ac-bar');
        new IntersectionObserver(([e]) => {
            const show = !e.isIntersecting && !!cur;
            bar.hidden = !show; document.body.classList.toggle('ac-barred', show);
        }).observe($('sk-deck'));

        // ── input ──
        D('play').addEventListener('click', toggle); $('ac-bar-play').addEventListener('click', toggle);
        D('next').addEventListener('click', next); $('ac-bar-next').addEventListener('click', next);
        D('prev').addEventListener('click', prev);
        D('shuffle').addEventListener('click', () => { shuffle = !shuffle; bag = []; paint(false); });
        [D('scrub'), $('ac-bar-scrub')].forEach(s => s.addEventListener('input', e => seek(e.target.value / 1000 * audio.duration)));
        D('title').addEventListener('click', () => { const li = cur && document.querySelector(album() ? '.al-tr.now' : `.ac-idea[data-i="${cur[0]}"]`); li && li.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); });
        // an opened row that unfolds below the screen (or under the mini bar) scrolls up just enough to show its takes, never past its own top
        function reveal() {
            if (!open) return;
            const li = list.querySelector(`.ac-idea[data-i="${open.i}"]`); if (!li) return;
            const r = li.getBoundingClientRect(), room = innerHeight - (bar.hidden ? 0 : bar.offsetHeight);
            const by = Math.min(r.bottom - room + 8, r.top - 8);
            if (r.bottom > room && by > 0) scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
        document.addEventListener('click', e => {
            const setOpen = o => { open = o; commit(false); requestAnimationFrame(reveal); };
            const vb = e.target.closest('[data-v]');
            if (vb) { st.v = vb.dataset.v; open = null; return commit(true); }
            const ab = e.target.closest('[data-al]');
            if (ab) { const from = st.v; st.v = 'albums'; st.al = ab.dataset.al; open = null; commit(true); if (from === 'songs') $('al-albums').scrollIntoView({ block: 'start' }); return; }
            if (e.target.closest('#al-art, .al-sleeve') && album().art) return artwork(album());
            if (e.target.closest('#al-play')) { const al = album(); return cur && al.tracks.includes(cur[0]) && !audio.paused ? audio.pause() : cur && al.tracks.includes(cur[0]) && audio.currentTime ? toggle() : cue(unid(view.queue[0]), true); }
            const tk = e.target.closest('[data-takes]');
            if (tk) { const i = +tk.dataset.takes; open = open && open.i === i ? null : { i, only: null }; return commit(false); }
            const fr = e.target.closest('[data-new]');
            if (fr && st.v === 'albums') { const [i] = unid(fr.dataset.new); open = null; if (albumOf[i]) st.al = albumOf[i].slug; else { Object.assign(st, { v: 'songs', s: 'everything', md: false, d: 0, mo: 0, n: '', m: '', t0: lo, t1: hi, q: '' }); moreOpen = false; } commit(true); return cue(unid(fr.dataset.new), true); }
            if (fr) {   // a new recording the filters hide: clear them, so it has its place in the queue
                if (!view.queue.includes(fr.dataset.new)) { Object.assign(st, { s: 'everything', md: false, d: 0, mo: 0, n: '', m: '', t0: lo, t1: hi, q: '' }); moreOpen = false; commit(true); }
                return cue(unid(fr.dataset.new), true);
            }
            const t = e.target.closest('.ac-title[data-o]');
            if (t) { const i = +t.dataset.o; return setOpen(open && open.i === i && !open.only ? null : { i, only: null }); }
            const all = e.target.closest('[data-all]');
            if (all) return setOpen({ i: +all.dataset.all, only: null });
            const cl = e.target.closest('[data-cl]');
            if (cl) { const [i, ks] = cl.dataset.cl.split(':'); const only = ks.split(',').map(Number);
                return setOpen(open && open.i === +i && open.only && open.only.join() === only.join() ? null : { i: +i, only }); }
            const sq = e.target.closest('.ac-mk[data-r]');
            if (sq) { const [i, k] = unid(sq.dataset.r);
                if (open && open.i === i && open.only && open.only.join() === String(k)) return setOpen(null);
                open = { i, only: [k] }; history.replaceState(null, '', '#' + hashOf()); cue([i, k], true); return requestAnimationFrame(reveal); }
            const r = e.target.closest('[data-r]');
            if (r) return cue(unid(r.dataset.r), true);
            const s = e.target.closest('.ac-st[data-s]');
            if (s) { st.s = s.dataset.s; return commit(true); }
            if (e.target.closest('#ac-md')) { st.md = !st.md; return commit(true); }
            if (e.target.closest('#ac-more')) { moreOpen = !moreOpen; return render(); }
            if (e.target.closest('#ac-clear')) { Object.assign(st, { s: 'everything', md: false, d: 0, mo: 0, n: '', m: '', t0: lo, t1: hi, q: '' }); moreOpen = false; return commit(true); }
            const y = e.target.closest('.ac-yr');
            if (y) { st.d = +y.dataset.y; st.mo = 0; return commit(true); }
            const mb = e.target.closest('.ac-mo');
            if (mb) { st.mo = +mb.dataset.mo; return commit(true); }
            if (e.target.closest('.ac-all')) { if (st.mo) st.mo = 0; else st.d = 0; return commit(true); }
            const ik = e.target.closest('.ac-ikey');
            if (ik) { const [n, m] = ik.dataset.k.split(' '); const same = st.n === n && st.m === m; st.n = same ? '' : n; st.m = same ? '' : m; moreOpen = true; return commit(true); }
            const k = e.target.closest('button.ac-k');
            if (k && k.dataset.n) { st.n = st.n === k.dataset.n ? '' : k.dataset.n; return commit(false); }
            if (k && k.dataset.m) { st.m = st.m === k.dataset.m ? '' : k.dataset.m; return commit(false); }
        });
        qEl.addEventListener('input', () => { st.q = qEl.value; commit(false); });
        const onTempo = e => {
            let a = +t0.value, b = +t1.value;
            if (a > b) { if (e.target === t0) a = b; else b = a; }
            st.t0 = a; st.t1 = b; commit(false);
        };
        t0.addEventListener('input', onTempo); t1.addEventListener('input', onTempo);
        // space plays/pauses anywhere but a text box (site-wide rule): after a click, space is the player's; after Tab, it presses the focused control
        let spaceVia = 'pointer';   // how you last moved: a click/tap hands space to the player, Tab hands it to the focused control
        addEventListener('pointerdown', () => { spaceVia = 'pointer'; }, true);
        addEventListener('keydown', e => { if (e.key === 'Tab') spaceVia = 'keyboard'; }, true);
        const spaceIsOurs = e => { const t = e.target instanceof Element ? e.target : document.body;
            return e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && !t.closest('input, textarea, select, [contenteditable], audio, video') && (t === document.body || spaceVia === 'pointer'); };
        document.addEventListener('keydown', e => { if (spaceIsOurs(e)) { e.preventDefault(); e.stopPropagation(); toggle(); } }, true);
        // keys: ↓/↑ next/previous song down the list, ←/→ seek 10s (with shift: previous/next in the queue), n/p next/previous, s shuffle (space: above)
        document.addEventListener('keydown', e => {
            const el = e.target instanceof Element ? e.target : document.body;
            if (e.key === 'Escape' && document.querySelector('dialog[open]')) return;   // it closes the artwork, not the row behind
            if (e.key === 'Escape' && open) { const i = open.i; open = null; commit(false); const t = list.querySelector(`.ac-title[data-o="${i}"]`); t && t.focus(); return; }
            if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, select')) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? next() : seek(audio.currentTime + 10); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? prev() : seek(audio.currentTime - 10); }
            else if (e.key === 'n') next();
            else if (e.key === 'p') prev();
            else if (e.key === 's') D('shuffle').click();
        });
        // pressing anywhere else on a row (thumb, text, empty timeline) opens it, through its title button
        list.addEventListener('click', e => {
            if (e.target.closest('button, a, input')) return;
            const li = e.target.closest('.ac-idea'); li && li.querySelector('.ac-title').click();
        });
        let resizing; window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(render, 150); });
        window.addEventListener('popstate', fromHash);
        window.addEventListener('hashchange', fromHash);
        fromHash();
    });
})();
