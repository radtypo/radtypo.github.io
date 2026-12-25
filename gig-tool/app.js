// gig to album: the page. The ear runs in a worker; audio never leaves the device.
import { RATE } from './ear/features.js'; import { unpack, pack } from './ear/pack.js'; import { openRecording } from './audio/decode.js';
const $ = id => document.getElementById(id), el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const mmss = s => { s = Math.max(0, Math.round(s)); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0, q = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${q}` : `${m}:${q}`; };
const secs = t => { const p = String(t).trim().split(':'); if (!p.length || p.length > 3 || p.some(x => !/^\d+(\.\d+)?$/.test(x))) return null; return p.reduce((a, x) => a * 60 + +x, 0); };
const norm = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘`]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const say = (t, bad) => { $('status').textContent = t; $('status').className = bad ? 'bad' : ''; };
const progress = p => { $('bar').hidden = p == null; if (p != null) $('bar').firstElementChild.style.width = Math.round(p * 100) + '%'; };
const CFG = { opt: { bias: 1.6, jump: 30, smooth: 1, w: [0.75, 0.25] } };

let refs = [], gig = { name: 'example gig', songs: [], raw: [], duration: 1, file: null, example: true }, busy = false, now = -1;

// ── the worker, one job at a time ─────────────────────────────
const worker = new Worker('ear/worker.js', { type: 'module' }); let wait = null, eaten = null;
worker.onmessage = ({ data: m }) => {
  if (m.t === 'ate') eaten?.(); else if (m.t === 'progress') progress(0.6 + 0.4 * m.p);
  else if (m.t === 'error') { wait?.no(Error(m.message)); wait = null; } else { wait?.ok(m); wait = null; }
};
worker.onerror = e => { wait?.no(Error(e.message || 'the listening part of this page failed to load')); wait = null; };
const ask = m => new Promise((ok, no) => { wait = { ok, no }; worker.postMessage(m); });
async function listen(rec, id, onP) {
  worker.postMessage({ t: 'begin' }); let hanging = 0;
  await rec.stream(RATE, x => { hanging++; eaten = () => hanging--; const c = x.slice(); worker.postMessage({ t: 'audio', id, x: c }, [c.buffer]); }, onP);
  return (await ask({ t: 'end', id })).feat;
}

// ── songs taught on this device ───────────────────────────────
const store = () => new Promise((ok, no) => { const r = indexedDB.open('gig-to-album', 1); r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' }); r.onsuccess = () => ok(r.result.transaction('songs', 'readwrite').objectStore('songs')); r.onerror = () => no(r.error); });
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const title = id => refs.find(r => r.id === id)?.title ?? id;

async function start() {
  const base = await (await fetch('refs.json')).json(); refs = base.map(r => ({ ...r, feat: unpack(r.h) }));
  try { for (const r of await done((await store()).getAll())) refs.push({ ...r, mine: true, feat: unpack(r.h) }); } catch { /* private window: taught songs last until it closes */ }
  drawKnown(); const s = await (await fetch('status.json')).json(); drawStatus(s);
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
async function take(file) {
  if (busy || !file) return; busy = true; $('file').disabled = $('teach').disabled = true;
  try {
    say(`Opening ${file.name}…`); progress(0); const t0 = performance.now();
    const rec = await openRecording(file, { onWarning: w => say(w.message) });
    say(`Listening to ${mmss(rec.duration)} of ${file.name}…`); await listen(rec, 'gig', p => progress(p * 0.6));
    say(`Comparing it with ${new Set(refs.map(r => r.id)).size} songs…`);
    const { r } = await ask({ t: 'identify', refs: refs.map(q => ({ song: q.id, feat: { n: q.feat.n, f: q.feat.f } })), cfg: CFG });
    load({ name: file.name.replace(/\.\w+$/, ''), duration: rec.duration, songs: r.songs, file, rec, src: URL.createObjectURL(file) });
    const sure = r.songs.filter(s => s.song).length; say(`${file.name}: ${sure} named, ${r.songs.length - sure} not sure. Took ${mmss((performance.now() - t0) / 1000)}.`);
    $('gig').scrollIntoView({ block: 'start' });
  } catch (e) { say(`Couldn’t use ${file.name}: ${e.message}`, true); }
  progress(null); busy = false; $('file').disabled = $('teach').disabled = false; $('file').value = '';
}
async function teach(files) {
  if (busy) return; busy = true; $('teach').disabled = $('file').disabled = true; const failed = []; let k = 0;
  for (const f of files) {
    const t = f.name.replace(/\.\w+$/, '').replace(/^\s*(\d{1,2}[-–. _]+)+/, '').trim().toLowerCase() || f.name, id = norm(t).replace(/ /g, '-');
    say(`Learning ${t} (${++k} of ${files.length})…`); progress(0);
    try { const rec = await openRecording(f), feat = await listen(rec, 'ref', progress), row = { id, title: t, kind: 'taught', seconds: Math.round(feat.n / 2), h: pack(feat) }; refs = refs.filter(r => !(r.mine && r.id === id)); refs.push({ ...row, mine: true, feat: unpack(row.h) }); try { await done((await store()).put(row)); } catch {} drawKnown(); }
    catch (e) { failed.push(`${f.name} (${e.message})`); }
  }
  say(failed.length ? `Learned ${files.length - failed.length}. Couldn’t read ${failed.join(', ')}.` : `Learned ${files.length} ${files.length === 1 ? 'song' : 'songs'}. Now drop in the gig.`, failed.length);
  progress(null); busy = false; $('teach').disabled = $('file').disabled = false; $('teach').value = '';
}

// ── the set list ──────────────────────────────────────────────
function load(g) {
  if (gig.src?.startsWith('blob:')) URL.revokeObjectURL(gig.src);
  gig = { ...g, raw: structuredClone(g.songs), songs: g.songs.map(s => ({ ...s, title: s.song ? title(s.song) : '', ok: false })) };
  $('gigname').textContent = gig.name; $('audio').src = gig.src; now = -1; $('scored').replaceChildren(); $('copyscore').hidden = true; draw(); dispatchEvent(new CustomEvent('gig', { detail: gig }));
}
const doubt = s => !s.title;
function draw() {
  const D = gig.duration;
  $('time').replaceChildren(...gig.songs.map((s, i) => { const b = el('button', { type: 'button', className: doubt(s) ? 'doubt' : '', textContent: s.title || (s.guess ? title(s.guess) + '?' : 'not sure'), onclick: e => { e.stopPropagation(); go(s.start, i); } }); b.style.left = s.start / D * 100 + '%'; b.style.width = (s.end - s.start) / D * 100 + '%'; b.ariaLabel = `${mmss(s.start)}, ${s.title || 'not sure'}`; return b; }), el('i', { id: 'head' }));
  const step = [60, 120, 300, 600, 900, 1800].find(x => D / x <= Math.max(4, $('time').clientWidth / 75)) || 3600; $('ticks').replaceChildren(...Array.from({ length: Math.floor(D / step) + 1 }, (_, i) => { const t = el('span', { textContent: mmss(i * step) }); t.style.left = Math.min(97, i * step / D * 100) + '%'; return t; }));
  $('list').replaceChildren(...gig.songs.map((s, i) => {
    const pick = el('select', { ariaLabel: 'song title' }), ids = [...new Set(refs.map(r => r.id))].sort((a, b) => title(a).localeCompare(title(b)));
    const first = [...new Set([s.guess, ...(s.others || [])].filter(Boolean))];
    pick.append(new Option('not sure', '')); if (first.length) pick.append(Object.assign(el('optgroup', { label: 'closest' }), {})), pick.lastChild.append(...first.map(id => new Option(title(id), title(id))));
    const all = el('optgroup', { label: 'all songs' }); all.append(...ids.filter(x => !first.includes(x)).map(id => new Option(title(id), title(id)))); pick.append(all);
    if (s.title && ![...pick.options].some(o => o.value === s.title)) pick.append(new Option(s.title, s.title)); pick.append(new Option('another song…', '\u0000'), new Option('not music: remove', '\u0001')); pick.value = s.title;
    pick.onchange = () => { if (pick.value === '\u0001') { gig.songs.splice(i, 1); return draw(); } if (pick.value === '\u0000') { const t = el('input', { type: 'text', ariaLabel: 'song title', placeholder: 'title' }); pick.replaceWith(t); t.focus(); t.onchange = () => { s.title = t.value.trim(); s.ok = !!s.title; draw(); }; return; } s.title = pick.value; s.ok = !!s.title; draw(); };
    const at = el('input', { type: 'text', value: mmss(s.start), ariaLabel: 'start time', inputMode: 'text' }); at.onchange = () => { const v = secs(at.value); if (v != null && v < s.end) s.start = v; draw(); };
    const ok = el('button', { type: 'button', textContent: s.ok ? 'checked' : 'looks right', className: 'ok' + (s.ok ? ' on' : ''), disabled: !s.title, ariaPressed: String(s.ok), onclick: () => { s.ok = !s.ok; draw(); } });
    const why = doubt(s) ? (s.guess ? `Not sure. Closest is ${title(s.guess)}${s.others?.[0] ? `, then ${title(s.others[0])}` : ''}.` : 'Sounds like music, but nothing it knows.') : '';
    return el('li', { className: i === now ? 'now' : '' }, el('button', { type: 'button', className: 'p', textContent: '▶', ariaLabel: `play from ${mmss(s.start)}`, onclick: () => go(s.start, i) }), at, pick, el('span', { className: 'len', textContent: mmss(s.end - s.start) }), ok, el('span', { className: 'why', textContent: why }));
  }));
  const left = gig.songs.filter(s => !s.ok).length; $('summary').textContent = `${gig.songs.length} songs, ${mmss(gig.songs.reduce((a, s) => a + s.end - s.start, 0))} of music. ${left ? `${left} still to check by ear.` : 'All checked by a person.'}`;
  dispatchEvent(new CustomEvent('setlist', { detail: gig }));
}
const A = $('audio');
function go(t, i) { try { A.currentTime = t; } catch {} A.play().catch(e => say(`This browser couldn’t play it: ${e.message}`, true)); }
A.ontimeupdate = () => { const t = A.currentTime, h = $('head'); if (h) h.style.left = t / gig.duration * 100 + '%'; $('clock').textContent = mmss(t); const i = gig.songs.findIndex(s => t >= s.start - 0.3 && t < s.end); if (i !== now) { now = i; [...$('list').children].forEach((li, k) => li.className = k === i ? 'now' : ''); [...$('time').querySelectorAll('button')].forEach((b, k) => b.classList.toggle('now', k === i)); } };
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
for (const t of ['dragover', 'dragenter']) $('drop').addEventListener(t, e => { e.preventDefault(); $('drop').classList.add('over'); });
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('over')); $('drop').addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); });
start().catch(e => say(`This page didn’t load fully: ${e.message}`, true));
