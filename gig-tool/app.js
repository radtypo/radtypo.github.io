// gig to album: the page. The ear runs in a worker; audio never leaves the device.
import { RATE } from './ear/features.js'; import { unpack, pack } from './ear/pack.js'; import { openRecording } from './audio/decode.js';
import { $, el, mmss, working } from './ui.js';
const secs = t => { const p = String(t).trim().split(':'); if (!p.length || p.length > 3 || p.some(x => !/^\d+(\.\d+)?$/.test(x))) return null; return p.reduce((a, x) => a * 60 + +x, 0); };
const norm = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘`]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const say = (t, bad) => { $('status').textContent = t; $('status').className = bad ? 'bad' : ''; };
const note = t => { $('note').textContent = t; };     // said beside the list, where the person is looking
const progress = p => { $('bar').hidden = p == null; if (p != null) $('bar').firstElementChild.style.width = Math.round(p * 100) + '%'; };
const CFG = {};

let refs = [], gig = { name: 'example gig', songs: [], raw: [], duration: 1, file: null, example: true }, busy = false, now = -1, stopped = null;

// ── the worker, one job at a time ─────────────────────────────
let worker, wait = null, eaten = null;
const hear = () => {
worker = new Worker('ear/worker.js', { type: 'module' });
worker.onmessage = ({ data: m }) => {
  if (m.t === 'ate') eaten?.(); else if (m.t === 'progress') { if (!stopped) progress(0.6 + 0.4 * m.p); }
  else if (m.t === 'error') { wait?.no(Error(m.message)); wait = null; } else { wait?.ok(m); wait = null; }
};
worker.onerror = e => { wait?.no(Error(e.message || 'the listening part of this page failed to load')); wait = null; };
};
hear();
const ask = m => new Promise((ok, no) => { wait = { ok, no }; worker.postMessage(m); });
// stop: nothing is kept from a half-heard recording, so the worker starts afresh
const halt = () => { if (stopped) throw stopped; };
$('halt').onclick = () => { stopped = Error('Stopped.'); say('Stopping…'); worker.terminate(); wait?.no(stopped); wait = null; hear(); eaten?.(); };
async function listen(rec, id, onP) {
  worker.postMessage({ t: 'begin' }); let hanging = 0, go = null; halt(); eaten = () => { hanging--; go?.(); };
  await rec.stream(RATE, async x => { halt(); hanging++; const c = x.slice(); worker.postMessage({ t: 'audio', id, x: c }, [c.buffer]); while (hanging > 8) { await new Promise(r => { go = r; setTimeout(r, 5000); }); halt(); } }, onP);
  return (await ask({ t: 'end', id })).feat;
}

// ── songs taught on this device ───────────────────────────────
const store = () => new Promise((ok, no) => { const r = indexedDB.open('gig-to-album', 1); r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' }); r.onsuccess = () => ok(r.result.transaction('songs', 'readwrite').objectStore('songs')); r.onerror = () => no(r.error); });
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const title = id => refs.find(r => r.id === id)?.title ?? id;

async function start() {
  const base = await (await fetch('refs.json')).json(); refs = base.map(r => ({ ...r, feat: unpack(r) }));
  try { const old = []; for (const r of await done((await store()).getAll())) { try { refs.push({ ...r, mine: true, feat: unpack(r) }); } catch { old.push(r.title); } } if (old.length) say(`The ear has improved since you taught it ${old.join(', ')}. Please add ${old.length === 1 ? 'it' : 'them'} again.`, true); } catch { /* private window: taught songs last until it closes */ }
  drawKnown(); const s = await (await fetch('status.json')).json(); drawStatus(s);
  const last = kept()[0]; if (last && gig.example && !busy) { try { load(last); say(`Your last gig, ${last.name}, is back with your corrections. Choose the recording again to hear it or make the album.`); return; } catch { /* kept by an older version */ } }
  const ex = await (await fetch('example.json')).json(); if (gig.example && !gig.songs.length) load({ ...ex, name: ex.name, example: true, src: 'example.mp3' });
}
function drawKnown() {
  const own = refs.filter(r => r.mine), ids = new Set(refs.map(r => r.id));
  $('knowntext').textContent = `${ids.size} songs: ${new Set(refs.filter(r => !r.mine).map(r => r.id)).size} released by rad.typo${own.length ? `, ${new Set(own.map(r => r.id)).size} you taught it` : ''}. Anything else should come back as “not sure”.`;
  $('songs').replaceChildren(...refs.filter((r, i) => refs.findIndex(q => q.id === r.id) === i).sort((a, b) => a.title.localeCompare(b.title)).map(r => {
    const li = el('li', {}, r.title); if (r.mine) li.append(el('button', { type: 'button', textContent: 'forget', ariaLabel: `forget ${r.title}`, onclick: async () => { refs = refs.filter(q => q.id !== r.id || !q.mine); try { (await store()).delete(r.id); } catch {} drawKnown(); } })); return li;
  }));
}

// ── a recording in ────────────────────────────────────────────
// What was heard and corrected is kept on this device, so a closed page costs nothing but choosing the file again.
const KEEP = 'gta_gigs', keyOf = f => `${f.name}|${f.size}`;
const kept = () => { try { return JSON.parse(localStorage.getItem(KEEP)) || []; } catch { return []; } };
function keepGig() {
  if (gig.example || !gig.key) return; const { file, rec, src, ...g } = gig;
  try { localStorage.setItem(KEEP, JSON.stringify([g, ...kept().filter(x => x.key !== g.key)].slice(0, 5))); } catch { /* private window */ }
}
addEventListener('keep', keepGig);
const busyNow = b => { busy = b; $('file').disabled = $('teach').disabled = $('again').disabled = b; $('halt').hidden = !b; stopped = null; };

async function take(file, fresh) {
  if (!file) return; if (busy) return say('One at a time: press stop first to use another file.'); busyNow(true); const warned = [], had = !fresh && kept().find(g => g.key === keyOf(file)); let ok = false;
  dispatchEvent(new CustomEvent('taking', { detail: { key: keyOf(file) } }));
  try {
    say(`Opening ${file.name}…`); progress(0); const t0 = performance.now();
    await working('gig', async () => {
      const rec = await openRecording(file, { onWarning: w => w.code === 'ALIGN' ? console.warn(w.message) : w.code === 'TRUNCATED' && warned.push(w.message) }); halt();
      const base = { file, rec, src: URL.createObjectURL(file) };
      if (had) { load({ ...had, ...base }); say(`${file.name}: your set list is back as you left it.`); return; }
      if (rec.duration < 20) throw Error('it’s only a few seconds long');
      say(`Listening to ${mmss(rec.duration)} of ${file.name}. Keep this page open.`); await listen(rec, 'gig', p => progress(p * 0.6));
      say(`Comparing it with ${new Set(refs.map(r => r.id)).size} songs…`);
      const { r } = await ask({ t: 'identify', refs: refs.map(q => ({ song: q.id, feat: q.feat })), cfg: CFG }); halt();
      load({ key: keyOf(file), name: file.name.replace(/\.\w+$/, ''), duration: rec.duration, recordedAt: rec.recordedAt?.toISOString(), songs: r.songs, claim: fresh ? gig.claim : undefined, album: fresh ? gig.album : undefined, ...base }); keepGig();
      const sure = r.songs.filter(s => s.song).length; say(r.songs.length ? `${file.name}: ${sure} named, ${r.songs.length - sure} not sure. Took ${mmss((performance.now() - t0) / 1000)}.` : `${file.name}: no songs found. If there’s music in it, play it and press “add a song” where each song starts.`);
    });
    if (warned.length) $('status').append(' ' + warned.join(' ')); ok = true;
  } catch (e) { if (e === stopped) say('Stopped.'); else say(`Couldn’t use ${file.name}: ${e.message}`, true); }
  dispatchEvent(new Event('took')); progress(null); busyNow(false); $('file').value = ''; $('again').hidden = !gig.file; if (ok) $('gig').scrollIntoView({ block: 'start' });
}
$('again').onclick = () => take(gig.file, true);
async function teach(files) {
  if (busy || !files.length) return; busyNow(true); const failed = []; let k = 0, learned = 0;
  await working('teach', async () => { for (const f of files) {
    const t = f.name.replace(/\.\w+$/, '').replace(/^\s*(\d{1,2}[-–. _]+)+/, '').trim().toLowerCase() || f.name, id = norm(t).replace(/ /g, '-');
    say(`Learning ${t} (${++k} of ${files.length})…`); progress(0);
    try { const rec = await openRecording(f), feat = await listen(rec, 'ref', progress), row = { id, title: t, kind: 'taught', seconds: Math.round(feat.n / 2), ...pack(feat) }; refs = refs.filter(r => !(r.mine && r.id === id)); refs.push({ ...row, mine: true, feat: unpack(row) }); try { await done((await store()).put(row)); } catch {} learned++; drawKnown(); }
    catch (e) { if (e === stopped) break; failed.push(`${f.name} (${e.message})`); }
  } });
  say(failed.length ? `Learned ${learned}. Couldn’t read ${failed.join(', ')}.` : `${stopped ? 'Stopped. ' : ''}Learned ${learned} ${learned === 1 ? 'song' : 'songs'}. ${gig.file ? 'Press “listen again” to use them on this gig.' : 'Now drop in the gig.'}`, failed.length);
  progress(null); busyNow(false); $('teach').value = '';
}

// ── the set list ──────────────────────────────────────────────
function load(g) {
  if (gig.src?.startsWith('blob:')) URL.revokeObjectURL(gig.src);
  gig = g.raw ? { ...g } : { ...g, raw: structuredClone(g.songs), songs: g.songs.map(s => ({ ...s, title: s.song ? title(s.song) : '', ok: false })) };
  $('gigname').textContent = gig.name; if (gig.src) $('audio').src = gig.src; else $('audio').removeAttribute('src'); now = -1; removed = null; $('undo').hidden = true; $('list').replaceChildren(); $('clock').textContent = '0:00'; $('add').textContent = 'add a song'; note(''); $('scored').replaceChildren(); $('copyscore').hidden = true; draw(); dispatchEvent(new CustomEvent('gig', { detail: gig }));
}
const doubt = s => !s.title;
function draw() {
  const D = gig.duration;
  $('time').replaceChildren(...gig.songs.map((s, i) => { const b = el('button', { type: 'button', className: doubt(s) ? 'doubt' : '', textContent: s.title || (s.guess ? title(s.guess) + '?' : 'not sure'), onclick: e => { e.stopPropagation(); go(s.start); } }); b.style.left = s.start / D * 100 + '%'; b.style.width = (s.end - s.start) / D * 100 + '%'; b.ariaLabel = `${mmss(s.start)}, ${s.title || 'not sure'}`; return b; }), el('i', { id: 'head' }));
  const step = [60, 120, 300, 600, 900, 1800].find(x => D / x <= Math.max(4, $('time').clientWidth / 75)) || 3600; $('ticks').replaceChildren(...Array.from({ length: Math.floor(D / step) + 1 }, (_, i) => { const t = el('span', { textContent: mmss(i * step) }); t.style.left = Math.min(97, i * step / D * 100) + '%'; return t; }));
  const rows = gig.songs.map(row); for (const li of [...$('list').children]) if (!rows.includes(li)) li.remove();
  rows.forEach((li, i) => { if ($('list').children[i] !== li) $('list').insertBefore(li, $('list').children[i] || null); li.update(); li.className = i === now ? 'now' : ''; });
  const left = gig.songs.filter(s => !s.ok).length, n = gig.songs.length; $('summary').textContent = n ? `${n} ${n === 1 ? 'song' : 'songs'}, ${mmss(gig.songs.reduce((a, s) => a + s.end - s.start, 0))} of music. ${left ? `${left} still to check by ear.` : 'All checked by a person.'} The two times are where each song starts and ends.` : 'No songs in this list yet.';
  note(''); dispatchEvent(new CustomEvent('setlist', { detail: gig })); keepGig();
}
// One row a song, made once and updated in place: redrawing it would swallow a press or lose the keyboard’s place.
const made = new WeakMap(); let removed = null;
function row(s) {
  if (made.has(s)) return made.get(s);
  const at = () => gig.songs.indexOf(s), pick = el('select', { ariaLabel: 'song title' }), other = el('input', { type: 'text', ariaLabel: 'song title', placeholder: 'title', hidden: true });
  const options = () => {
    const ids = [...new Set(refs.map(r => r.id))].sort((a, b) => title(a).localeCompare(title(b))), first = [...new Set([s.guess, ...(s.others || [])].filter(Boolean))], opt = id => new Option(title(id), title(id));
    pick.replaceChildren(new Option('not sure', '')); if (first.length) { const g = el('optgroup', { label: 'closest' }); g.append(...first.map(opt)); pick.append(g); }
    const all = el('optgroup', { label: 'all songs' }); all.append(...ids.filter(x => !first.includes(x)).map(opt)); pick.append(all);
    if (s.title && ![...pick.options].some(o => o.value === s.title)) pick.append(new Option(s.title, s.title)); pick.append(new Option('another song…', '\u0000'), new Option('not music: remove', '\u0001'));
  };
  const named = t => { s.title = t; s.ok = !!t; draw(); };
  pick.onchange = () => {
    if (pick.value === '\u0001') { removed = [s, at()]; $('undo').hidden = false; $('undo').textContent = `put back ${s.title || 'the song at ' + mmss(s.start)}`; const next = $('list').children[at() + 1] || $('list').children[at() - 1]; gig.songs.splice(at(), 1); draw(); (next?.querySelector('select') || $('undo')).focus({ preventScroll: true }); return; }
    if (pick.value === '\u0000') { pick.hidden = true; other.hidden = false; other.value = ''; other.focus(); return; } named(pick.value);
  };
  const back = keep => { if (other.hidden) return; const t = other.value.trim(), here = document.activeElement === other; other.hidden = true; pick.hidden = false; if (keep && t) named(t); else pick.value = s.title; if (here) pick.focus({ preventScroll: true }); };
  other.onblur = () => back(true); other.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) back(true); else if (e.key === 'Escape') back(false); };
  const from = el('input', { type: 'text', className: 'at', ariaLabel: 'start time' }), to = el('input', { type: 'text', className: 'at to', ariaLabel: 'end time' });
  const time = (box, set) => { box.onchange = () => { const v = secs(box.value), no = v == null ? 'Write times like 4:16 or 1:02:30.' : set(v); if (no) { box.setCustomValidity(no); box.reportValidity(); box.value = box.was; setTimeout(() => box.setCustomValidity(''), 4000); } else draw(); }; box.oninput = () => box.setCustomValidity(''); };
  time(from, v => { if (v > s.end - 1) return `This song ends at ${mmss(s.end)}: change that first.`; const p = gig.songs[at() - 1]; if (p && v < p.start + 1) return `The song before starts at ${mmss(p.start)}.`; s.start = v; s.check = false; if (p && p.end > v) p.end = v; });
  time(to, v => { if (v < s.start + 1) return `This song starts at ${mmss(s.start)}.`; const n = gig.songs[at() + 1]; if (n && v > n.start + 0.5) return `The next song starts at ${mmss(n.start)}: change that first.`; if (v > gig.duration + 1) return `The recording ends at ${mmss(gig.duration)}.`; s.end = Math.min(v, n ? n.start : gig.duration); });
  const play = el('button', { type: 'button', className: 'p', textContent: '▶', onclick: () => go(s.start) }), ok = el('button', { type: 'button', onclick: () => { s.ok = !s.ok; draw(); } }), why = el('span', { className: 'why' });
  const li = el('li', {}, play, from, pick, other, to, ok, why); let sum = '';
  li.update = () => {
    const k = refs.length + s.title; if (k !== sum) { sum = k; options(); } pick.value = s.title;
    from.value = from.was = mmss(s.start); to.value = to.was = mmss(s.end); play.ariaLabel = `play from ${mmss(s.start)}`;
    ok.textContent = s.ok ? 'checked' : 'looks right'; ok.className = 'ok' + (s.ok ? ' on' : ''); ok.disabled = !s.title; ok.ariaPressed = String(s.ok); ok.ariaLabel = `${s.title || 'this song'}: ${ok.textContent}`;
    why.textContent = s.added || s.ok ? '' : !doubt(s) ? (s.check ? 'Check where it starts.' : '') : (s.guess ? `Not sure. Closest is ${title(s.guess)}${s.others?.[0] ? `, then ${title(s.others[0])}` : ''}.` : 'Sounds like music, but nothing it knows.') + (s.check ? ' Check where it starts too.' : '');
  };
  made.set(s, li); return li;
}
$('undo').onclick = () => { if (!removed) return; const [s, i] = removed; removed = null; $('undo').hidden = true; gig.songs.splice(i, 0, s); draw(); row(s).querySelector('select').focus(); };
// A song the ear missed starts where the player is. Inside another song, it splits that one in two.
$('add').onclick = () => {
  const S = gig.songs; let t = A.currentTime || 0; if (!t && S.length) t = Math.min(S.at(-1).end, gig.duration - 1);
  const c = S.find(s => t >= s.start && t < s.end), i = c ? S.indexOf(c) + 1 : S.filter(s => s.start <= t).length;
  if (c && (t - c.start < 1 || c.end - t < 1)) return note(`${c.title || 'A song'} already starts or ends there. Play to where the missing song starts, then press “add a song”.`);
  const end = c ? c.end : Math.min(gig.duration, S[i]?.start ?? Infinity, t + 240); if (end - t < 1) return note('There’s no room for a song there. Play to where the missing song starts first.');
  const s = { song: null, guess: null, others: [], start: t, end, title: '', ok: false, added: true }; if (c) c.end = t;
  S.splice(i, 0, s); draw(); row(s).querySelector('select').focus();
};
const A = $('audio');
function go(t) { if (!gig.src) return note('Choose the recording again, at the top of the page, to hear it. Your set list is safe.'); try { A.currentTime = t; } catch {} note(''); A.play().catch(e => { if (e.name !== 'AbortError') note('This browser can’t play this kind of recording here. The album’s songs will play, once made.'); }); }
A.ontimeupdate = () => { const t = A.currentTime, h = $('head'); if (h) h.style.left = t / gig.duration * 100 + '%'; $('clock').textContent = mmss(t); $('add').textContent = `add a song at ${mmss(t)}`; const i = gig.songs.findIndex(s => t >= s.start - 0.3 && t < s.end); if (i !== now) { now = i; [...$('list').children].forEach((li, k) => li.className = k === i ? 'now' : ''); [...$('time').querySelectorAll('button')].forEach((b, k) => b.classList.toggle('now', k === i)); } };
A.onplay = A.onpause = () => $('play').textContent = A.paused ? 'play' : 'pause';
$('play').onclick = () => A.paused ? go(A.currentTime) : A.pause();
$('time').onclick = e => { const r = $('time').getBoundingClientRect(); go((e.clientX - r.left) / r.width * gig.duration); };
const copy = async (b, t) => { const w = b.textContent; try { await navigator.clipboard.writeText(t); b.textContent = 'copied'; } catch { b.textContent = 'couldn’t copy'; } setTimeout(() => b.textContent = w, 1500); };
$('copy').onclick = e => copy(e.target, gig.songs.map(s => `${mmss(s.start)} ${s.title || 'not sure'}${s.ok ? '' : ' (unchecked)'} (${mmss(s.end - s.start)})`).join('\n'));

// ── counting against a person's set list ──────────────────────
export function count(text, raw) {
  const T = text.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const m = l.replace(/^\d+[.)]\s+/, '').match(/^(\d+(?::\d+){1,2})?\s*[-–]?\s*(.*?)\s*(?:\(\d+:\d+\))?$/); return { at: m[1] ? secs(m[1]) : null, title: m[2], key: norm(m[2]) }; });
  const known = new Set(refs.map(r => norm(r.title))), P = raw.map(s => ({ ...s, key: s.song ? norm(title(s.song)) : null })), n = T.length, m = P.length;
  // line the two lists up in order: right name best, then nearest in time, "not sure" may stand for anything
  const S = Array.from({ length: n + 1 }, () => new Float64Array(m + 1)), fit = (t, p) => (p.key === t.key ? 10 : p.key ? 0.5 : 2) + (t.at == null ? 0 : Math.abs(t.at - p.start) <= 60 ? 3 : -6);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) S[i][j] = Math.max(S[i - 1][j], S[i][j - 1], S[i - 1][j - 1] + fit(T[i - 1], P[j - 1]));
  const pair = new Map(); for (let i = n, j = m; i && j;) { if (S[i][j] === S[i - 1][j]) i--; else if (S[i][j] === S[i][j - 1]) j--; else { pair.set(i - 1, P[j - 1]); i--; j--; } }
  const o = { songs: n, taught: 0, right: 0, unsure: 0, wrong: 0, timed: 0, in5: 0, stray: 0, rows: [] }, used = new Set(pair.values());
  T.forEach((t, i) => { const p = pair.get(i), k = known.has(t.key); if (k) o.taught++; const v = p?.key === t.key ? 'right' : p?.key ? 'wrong' : 'not sure'; if (v === 'right') o.right++; else if (v === 'wrong') o.wrong++; else if (k) o.unsure++; if (t.at != null) { o.timed++; if (p && Math.abs(p.start - t.at) <= 5) o.in5++; } o.rows.push([t.title, p ? (p.song ? title(p.song) : 'not sure') : 'missed', k ? v : v === 'wrong' ? 'wrong' : 'right to doubt', t.at != null && p ? `${p.start - t.at >= 0 ? '+' : '−'}${Math.abs(p.start - t.at).toFixed(0)} s` : '']); });
  o.stray = P.filter(p => p.key && !used.has(p)).length; return o;
}
$('score').onclick = () => {
  const t = $('truth').value; if (!t.trim()) { $('scored').textContent = 'Paste the set list first.'; return; }
  const o = count(t, gig.raw), line = `${o.right} of ${o.taught} songs it knows named right, ${o.unsure} not sure, ${o.wrong + o.stray} wrong${o.timed ? `; ${o.in5} of ${o.timed} starts within 5 seconds` : ''}.`;
  const tb = el('table', {}, el('tr', {}, ...['written', 'heard', 'result', 'start'].map(x => el('th', { textContent: x }))), ...o.rows.map(r => el('tr', {}, ...r.map(x => el('td', { textContent: x, className: x === 'wrong' ? 'bad' : '' })))));
  $('scored').replaceChildren(el('p', {}, el('b', { textContent: line })), el('div', { className: 'scroll' }, tb)); $('copyscore').hidden = false;
  $('copyscore').onclick = e => copy(e.target, `${gig.name} (${mmss(gig.duration)}): ${line}\n` + o.rows.map(r => r.join(' | ')).join('\n'));
};

function drawStatus(s) {
  $('score-so-far').replaceChildren(el('h2', { textContent: 'how good is it so far' }), el('p', { textContent: s.verdict }), el('div', { className: 'scroll' }, el('table', {}, el('tr', {}, ...s.head.map(x => el('th', { textContent: x }))), ...s.rows.map(r => el('tr', {}, ...r.map((x, i) => el('td', { textContent: x, className: i ? '' : 'n' })))))), el('p', { className: 'quiet', textContent: s.note }));
  $('score-so-far').querySelector('.quiet').style.marginTop = '12px';
  $('asks').replaceChildren(el('h2', { textContent: 'what I need from you' }), el('ol', {}, ...s.asks.map(a => el('li', {}, el('b', { textContent: a[0] + ' ' }), a[1]))), el('p', { className: 'quiet', textContent: `Updated ${s.updated}.` }));
}
$('file').onchange = e => take(e.target.files[0]); $('teach').onchange = e => teach([...e.target.files]);
// Anywhere on the page will do: a near miss would otherwise open the file and close the page.
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); });
// one thing playing at a time
document.addEventListener('play', e => document.querySelectorAll('audio').forEach(a => { if (a !== e.target) a.pause(); }), true);
await import('./album-ui.js').catch(e => say(`The album part didn’t load: ${e.message}`, true));
await import('./claim-ui.js').catch(e => say(`The claim part didn’t load: ${e.message}`, true));
start().catch(e => say(`This page didn’t load fully: ${e.message}`, true));
