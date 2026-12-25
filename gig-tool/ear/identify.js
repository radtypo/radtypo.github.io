// The ear, part 4: from a gig's features to a set list, with doubt shown. The matches say which song;
// the stretches of music (sound.js) say where songs begin and end.
import { FPS } from './features.js'; import { align, segment, KEYS } from './match.js'; import { describe, stretches } from './sound.js';
export const LIMITS = { sure: 30, margin: 38, bridge: 24, minUnknown: 45, hold: 24, holdMargin: 12, hint: 15, hintMargin: 8, dip: 0, top: 100, longest: 330, faint: 14, same: -1.6 };

export function identify(gig, refs, { opt = {}, limits = {}, progress } = {}) {
  const al = listen(gig, refs, opt, { ...LIMITS, ...limits }, progress); return { ...settle(gig, refs, segment(al), limits), align: al };
}

// from raw matches to songs with a start and an end
export function settle(gig, refs, segs, limits = {}) {
  const L = { ...LIMITS, ...limits }, end = gig.n / FPS;
  // one song split in two by a long solo or a stop is still one song
  const joined = [];
  for (const s of segs) {
    const p = joined.at(-1);
    const fair = x => x.score >= 24 && x.margin >= 12;   // not enough for a name, enough to carry one on
    if (p && p.song === s.song && s.start - p.end < 2.5 * L.bridge && fair(p) && fair(s) || p && p.song === s.song && s.start - p.end < L.bridge && s.refEnd > p.refStart + 0.3 * (p.refEnd - p.refStart) && !(s.refStart < 12 && p.refEnd > refLen(refs, p) - 25)) {
      // the stronger piece says where in the recording we are
      if (s.score > p.best) { p.best = s.score; p.refStart = Math.max(0, s.refStart - (s.start - p.start)); p.refEnd = s.refEnd; }
      else p.refEnd = Math.min(refLen(refs, p), Math.max(p.refEnd, s.refEnd));
      p.end = s.end; p.b = s.b; p.score += s.score; p.margin += Math.max(0, s.margin); p.rivals = [...p.rivals, ...s.rivals].sort((a, b) => b[1] - a[1]).filter((r, i, a) => a.findIndex(q => q[0] === r[0]) === i).slice(0, 3);
    } else joined.push({ ...s, best: s.score });
  }
  const snd = describe(gig), { list, e } = stretches(snd, L.sound), M = list.map(([a, b]) => ({ a: a / FPS, b: b / FPS })), loud = loudness(gig.level);
  const show = (s, start, stop) => { const ok = !!s && sure(s);
    return s ? { song: ok ? s.song : null, guess: s.song, sure: ok, start, end: stop, score: +s.score.toFixed(1), margin: +s.margin.toFixed(1), others: s.rivals.map(r => r[0]), matched: [s.start, s.end], ref: [s.refStart, s.refEnd] }
      : { song: null, guess: null, sure: false, start, end: stop, score: 0, margin: 0, others: [] }; };

  // matches strong enough to be a song of their own; the rest are only hints about what a stretch might be
  // (a true match moves through the recording at about the speed it moves through the gig; a chance one
  // circles or stalls. A faint match that opens right where the music does, at the top of the recording, counts.)
  for (const s of joined) { s.pace = (s.end - s.start) / Math.max(1, s.refEnd - s.refStart); s.from = s.start - Math.max(0, s.refStart - refHead(refs, s)) * clamp(s.pace, 0.9, 1.1); }
  const steady = s => (s.pace > 0.67 && s.pace < 1.6) || s.score > 1.5 * L.sure;
  const opens = (s, i) => { const p = joined[i - 1], near = x => s.from > x - 14 && s.from < x + 6; return s.refStart < 12 && s.score >= L.hint && s.margin >= L.hintMargin && s.pace > 0.85 && s.pace < 1.15 && (M.some(m => near(m.a)) || (p && p.score >= L.hold && Math.abs(p.end + refLen(refs, p) - p.refEnd - s.from) < 12)); };
  const sure = s => s.score >= L.sure && s.margin >= L.margin && steady(s);
  const held = joined.filter((s, i) => sure(s) || (s.score >= L.hold && s.margin >= L.holdMargin && s.refStart < L.top && steady(s)) || opens(s, i)), hints = joined.filter(s => !held.includes(s)), songs = [];
  held.forEach((s, i) => {
    const p = held[i - 1], q = songs.at(-1), lo = p ? p.end : 0, est = s.from;
    let k = M.findLastIndex(m => m.a <= s.start + 8); if (k >= 0 && M[k].b < s.start + 1 && M[k + 1]?.a < s.end) k++;
    let on = k >= 0 ? M[k].a : Math.max(0, est);
    // the recording says it began before a stop or a hole in the sound: go back over it
    while (k > 0 && M[k].a - M[k - 1].b < 12 && est < M[k - 1].b - 5 && M[k - 1].a > lo - 5 && est < M[k - 1].a + 45 && (Math.abs(est - M[k - 1].a) < 15 || mean(snd.wide, M[k - 1].b * FPS, M[k].a * FPS) > L.same)) on = M[--k].a;
    // a sparse opening of its own, cut off by a thin moment
    if (k > 0 && M[k].a === on && M[k - 1].a > lo && M[k].a - M[k - 1].b < 8 && M[k - 1].b - M[k - 1].a > 12 && s.start - M[k - 1].a < 75 && mean(snd.wide, M[k - 1].b * FPS, M[k].a * FPS) > L.same + 0.6) on = M[--k].a;
    let start; const low = s.start - on > s.refStart + 60 && s.refStart >= 15 ? dip(e, Math.max(on + 10, s.from - 20), s.start + 4) : null;
    if (low && low.v < L.dip) start = low.at;       // a longer run-up than the recording has: look for the join
    else if (on < 3 && s.refStart < 15 && est - on > 20) start = snap(loud, est, est - 6, est + 6, true);     // the recording opens on music from before the set
    else if (p && on <= lo + 1) {   // no pause since the last match: a segue. Put the border where the two recordings agree it should be
      const out = p.end + Math.max(0, refLen(refs, p) - p.refEnd), want = Math.min(s.start, Math.max(lo, s.refStart < 15 || est > out ? est : (est + out) / 2));
      start = snap(loud, want, Math.max(lo - 4, want - 10), Math.min(s.start + 4, want + 10), true);
    } else if (s.refStart < 15 && est - on > (s.score > 200 && s.pace > 0.85 && s.pace < 1.18 ? 40 : 75)) start = snap(loud, est, est - 10, s.start + 4, true);      // something else ran into it
    else start = on <= s.start + 2 ? on : on - est < 25 && s.refStart < 15 ? est : s.start;     // a quiet opening the sound alone missed
    if (est - start > 75) start = snap(loud, est, est - 12, s.start + 4, true);     // never swallow a whole other song
    start = Math.max(0, p ? p.start + 1 : 0, start); if (q && q.end > start) q.end = start;
    songs.push(show(s, start, Math.max(s.end, start + 1)));
  });
  // ends: on to the end of the music, unless far more follows than the recording has left
  songs.forEach((o, i) => {
    const s = held[i], next = songs[i + 1]?.start ?? end, left = s.end + Math.max(0, refLen(refs, s) - s.refEnd);
    let k = M.findLastIndex(m => m.a < s.end - 8), stop = k >= 0 && M[k].b > s.end ? M[k].b : k >= 0 ? Math.max(M[k].b, s.end - 6) : s.end;
    while (k >= 0 && M[k + 1] && M[k + 1].a - M[k].b < 12 && left > M[k + 1].a + 5 && M[k + 1].a < next - 5) stop = M[++k].b;
    if (stop - left > 75) stop = snap(loud, left, left - 6, left + 15, false);
    o.end = Math.max(o.start + 1, Math.min(stop, next));
  });
  // music that no match explains
  const out = []; let at = 0; const spans = (a, b) => hints.some(s => s.score > 25 && steady(s) && s.start < a - 12 && s.end > b + 12);     // one match running straight over a join
  const rest = (a, b) => {
    let g = []; const parts = M.map(m => ({ a: Math.max(a, m.a), b: Math.min(b, m.b) })).filter(m => m.b - m.a > 1);
    for (const m of parts) {
      const p = g.at(-1), hole = p ? m.a - p.b : 99, one = p && (hole < 2 || spans(p.b, m.a) || m.b - p.a < L.longest) && (hole < 3 || (hole < 20 && spans(p.b, m.a)) || (hole < 20 && mean(snd.wide, p.b * FPS, m.a * FPS) > (p.b - p.a > 75 && m.b - m.a > 75 ? L.same + 1.1 : L.same)) || (hole < 6 && (m.b - m.a < 45 || (p.b - p.a < 45 && p.b - p.a > 15))));
      if (one) p.b = m.b; else g.push({ ...m });
    }
    for (let i = 0; i < g.length; i++) {      // too long for one song: part it where the music thins out most
      const m = g[i], w = m.b - m.a > L.longest && dip(e, m.a + 60, m.b - 60); if (w && w.v < L.dip + 0.5 && !spans(w.at, w.at)) { g.splice(i--, 1, { a: m.a, b: w.at }, { a: w.at, b: m.b }); }
    }
    for (const m of g) {
      if (m.b - m.a < L.minUnknown || middle(snd.level, m.a * FPS, m.b * FPS) < -L.faint) continue;
      const over = s => Math.min(s.end, m.b) - Math.max(s.start, m.a), h = hints.filter(s => over(s) > 10).sort((x, y) => y.score - x.score)[0];
      out.push(show(h, m.a, m.b));
    }
  };
  for (const s of songs) { rest(at, s.start); out.push(s); at = s.end; } rest(at, end);
  return { songs: out, duration: end, stretches: M, matches: joined };
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// the thinnest three seconds between two times, and the moment the music comes back after them
function dip(e, a, b) {
  let v = 9, at = a; for (let i = Math.round(a * FPS); i <= b * FPS; i++) { const m = mean(e, Math.max(0, i - 5), Math.max(1, i)); if (m < v) { v = m; at = i / FPS; } }
  return { v, at };
}
const mean = (v, a, b) => { a = Math.round(a); b = Math.round(b); let s = 0; for (let i = a; i < b; i++) s += v[i]; return s / Math.max(1, b - a); };
// how long a recording plays before its fade has gone
const refLen = (refs, s) => { const v = refs[s.ref].feat.level, top = middle(v, 0, v.length); let i = v.length; while (i > 1 && v[i - 1] < top - 18) i--; return i / FPS; };
const refHead = (refs, s) => { const v = refs[s.ref].feat.level, top = middle(v, 0, v.length); let i = 0; while (i < 60 && v[i] < top - 18) i++; return i / FPS; };
const middle = (v, a, b) => { const q = [...v.subarray(Math.round(a), Math.round(b))].sort((x, y) => x - y); return q[q.length >> 1] ?? -99; };
function loudness(level) {
  const n = level.length, v = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, k = 0; for (let j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) { s += level[j]; k++; } v[i] = s / k; }
  const q = [...v].sort((a, b) => a - b), top = q[(n * 0.8) | 0]; return { v, top, limit: top - 9 };
}
// move an edge to the biggest rise (or fall) in level inside the window, if there is a clear one
function snap(loud, want, lo, hi, rise) {
  const { v } = loud, W = 3 * FPS; let best = 5, at = want;
  for (let i = Math.max(1, Math.round(lo * FPS)); i <= Math.min(v.length - 2, hi * FPS); i++) {
    let a = 0, b = 0, k = 0, m = 0; for (let j = 1; j <= W; j++) { if (i - j >= 0) { a += v[i - j]; k++; } if (i + j - 1 < v.length) { b += v[i + j - 1]; m++; } }
    const d = ((b / (m || 1)) - (a / (k || 1))) * (rise ? 1 : -1) - Math.abs(i / FPS - want) * 0.4;
    if (d > best) { best = d; at = i / FPS; }
  }
  return at;
}

// First listen for every song in the key it was recorded in; then give the stretches still without a sure
// name a second listen in nearby keys (a band tuned down, a phone running slow). Changing key costs a
// song some of its score, unless the band turns out to play everything in that other key.
function listen(gig, refs, opt, L, progress = () => {}) {
  const al = align(gig, refs, opt, p => progress(p * 0.4)), ok = s => s.score >= L.sure && s.margin >= L.margin;
  if (opt.rots || !refs.length) return al;
  const rest = []; let at = 0;
  for (const s of [...segment(al).filter(ok), { a: al.n, b: al.n }]) { if (s.a - at >= al.opt.minLen) rest.push([at, s.a]); at = s.b; }
  if (rest.length) al.tracks.push(...align(gig, refs, { ...opt, rots: KEYS.slice(1) }, p => progress(0.4 + p * 0.6), rest, al).tracks);
  const by = {}; for (const s of segment(al).filter(ok)) (by[s.rot] ||= new Set()).add(s.song);
  const [home, set] = Object.entries(by).sort((a, b) => b[1].size - a[1].size)[0] || [0, new Set()];
  if (set.size >= 3 && set.size > 2 * (by[0]?.size || 0)) al.opt.home = +home;
  return al;
}
