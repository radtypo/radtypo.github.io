// The ear, part 3: from a gig's features to a set list, with doubt shown.
import { FPS, DIM } from './features.js'; import { align, segment } from './match.js';
export const LIMITS = { sure: 80, margin: 45, bridge: 24, minUnknown: 50 };

export function identify(gig, refs, { opt = {}, limits = {}, progress } = {}) {
  const L = { ...LIMITS, ...limits }, al = align(gig, refs, opt, progress);
  let segs = segment(al);
  // one song split in two by a long solo or a stop is still one song
  const joined = [];
  for (const s of segs) {
    const p = joined.at(-1);
    const weak = x => x.score < L.sure || x.margin < L.margin;
    if (p && p.song === s.song && s.start - p.end < (weak(p) && weak(s) ? 2 * L.bridge : L.bridge) && (weak(p) && weak(s)) || p && p.song === s.song && s.start - p.end < L.bridge && s.refEnd > p.refStart + 0.3 * (p.refEnd - p.refStart) && !(s.refStart < 12 && p.refEnd > refLen(refs, p) - 25)) {
      p.end = s.end; p.b = s.b; p.refEnd = s.refEnd; p.score += s.score; p.margin += Math.max(0, s.margin); p.rivals = [...p.rivals, ...s.rivals].sort((a, b) => b[1] - a[1]).filter((r, i, a) => a.findIndex(q => q[0] === r[0]) === i).slice(0, 3);
    } else joined.push({ ...s });
  }
  const loud = loudness(gig.level);
  const songs = joined.map((s, i) => {
    const lo = i ? joined[i - 1].end : 0, hi = joined[i + 1]?.start ?? gig.n / FPS, len = refLen(refs, s);
    // the song began about as long before the match as the match sits inside the recording of it
    const start = snap(loud, Math.max(lo, s.start - s.refStart), Math.max(lo, s.start - s.refStart - 12), s.start + 4, true);
    const end = snap(loud, Math.min(hi, s.end + Math.max(0, len - s.refEnd)), s.end - 4, Math.min(hi, s.end + Math.max(0, len - s.refEnd) + 12), false);
    const sure = s.score >= L.sure && s.margin >= L.margin;
    return { song: sure ? s.song : null, guess: s.song, sure, start, end, score: +s.score.toFixed(1), margin: +s.margin.toFixed(1), others: s.rivals.map(r => r[0]), matched: [s.start, s.end], ref: [s.refStart, s.refEnd] };
  });
  for (let i = 1; i < songs.length; i++) if (songs[i].start < songs[i - 1].end) { const m = Math.max(songs[i - 1].matched[1], Math.min(songs[i].start, songs[i].matched[0])); songs[i - 1].end = Math.min(songs[i - 1].end, m); songs[i].start = Math.max(songs[i].start, songs[i - 1].end); }
  // stretches as loud and as long as a song that nothing matched
  const out = [], quiet = loud.limit; let at = 0;
  const gap = (a, b) => { let s = null, last = 0; for (let i = Math.round(a * FPS); i <= b * FPS; i++) { const on = i < b * FPS && loud.v[i] > quiet; if (on) { if (s === null) s = i; last = i; } else if (s !== null && (i - last > 5 * FPS || i >= b * FPS)) { if ((last - s) / FPS >= L.minUnknown) out.push({ song: null, guess: null, sure: false, start: s / FPS, end: last / FPS, score: 0, margin: 0, others: [] }); s = null; } } };
  for (const s of songs) { gap(at, s.start); out.push(s); at = s.end; } gap(at, gig.n / FPS);
  return { songs: out, duration: gig.n / FPS, align: al };
}
const refLen = (refs, s) => refs[s.ref].feat.n / FPS;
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
