// The ear, part 5: when does each song begin? The match says which song and roughly where; bands add and drop openings,
// crowds shout and guitars get tuned, so every half second before the song is surely under way is weighed as the start:
//   body    how much of what follows, up to the match, plays the song's own music (nothing before the start should)
//   step    the song's music in the eight seconds after, less that in the eight before
//   dip     how far the bass and low notes had fallen just before
//   hit     a sudden change in the sound there
//   turn    notes that change from what went before
//   tilt    more bass against the voice range in the ten seconds after than in the ten before: cheers and talk are all middle
//   told    what the recording says: its own beginning, carried back along the match
//   first   the start the stretches of music gave (identify.js)
// body and first are set by hand; the others were fitted to simulated gigs (test/starts-fit.py).
// A second opinion says how far to trust the answer. Instead of body it weighs these, fitted to simulated gigs with real
// crowds between the songs and bands that drift in time (test/simgig4.py, test/doubt-fit.py):
//   run     the odds of everything from that moment until the song is under way being this song and not the room: how well
//           it plays the song's own music, and how well its strokes keep the song's time (clapping, talk and tuning do not)
//   edge    the room just before it and the song just after
//   pace    the song's time after it, less that before
// The scores make a chance for each moment: a start with little of the second opinion's chance around it is worth a check.
import { FPS, DIM, SND, LOOKS, transpose } from './features.js';
export const WEIGHTS = { body: 3.5, step: 0.95, dip: 3.89, hit: 2.18, turn: 2.85, tilt: 1.1, told: 0.38, first: 1.5 }, DOUBT = 0.6;
const SECOND = { run: 0.36, edge: 0.77, pace: 0.57, step: 0.95, dip: 3.89, hit: 2.18, turn: 2.85, tilt: 1.1, told: 0.38, first: 1.5 };
const ODDS = [3.458, 3.514, 1.656, 3.653, -0.445, -0.217];   // music, time, music above 0, time above 0.45, both, always
const clamp = (x, a, b) => x < a ? a : x > b ? b : x, sum = v => { const c = new Float64Array(v.length + 1); for (let i = 0; i < v.length; i++) c[i + 1] = c[i] + v[i]; return c; };
const middle = v => { const q = [...v].sort((x, y) => x - y), n = q.length; return n ? (q[(n - 1) >> 1] + q[n >> 1]) / 2 : 0; };

// How well each frame a..b of the gig fits somewhere in frames j0..j1 of a recording (or of the gig itself): the best mean
// match along a line of like speed, over the 25 frames round it, the 17 from it on and the 17 up to it
const WINDOWS = [[-12, 12], [0, 16], [-16, 0]], PAD = 17;
export function fits(own, a, b, X, j0, j1, skip = 0) {
  const G = own.G, rows = b - a + 2 * PAD, W = j1 - j0, w = W + 1, D = new Float32Array((rows + 1) * w), out = WINDOWS.map(() => new Float32Array(b - a).fill(-2.5));
  for (let r = 0; r < rows; r++) {
    const i = a - PAD + r, at = (r + 1) * w, up = r * w; if (i < 0 || i >= G.n) { for (let j = 0; j < W; j++) D[at + j + 1] = D[up + j] - 2.5; continue; }
    const mu = own.limit[i], iv = own.scale[i], g = G.f, f = X.f, p = i * DIM;
    for (let j = 0, q = j0 * DIM; j < W; j++, q += DIM) {
      let c = -2.5; if (!skip || Math.abs(j0 + j - i) >= skip) { c = 0; for (let d = 0; d < DIM; d += 4) c += g[p + d] * f[q + d] + g[p + d + 1] * f[q + d + 1] + g[p + d + 2] * f[q + d + 2] + g[p + d + 3] * f[q + d + 3]; c = clamp((c - mu) * iv, -2.5, 3); }
      D[at + j + 1] = D[up + j] + c;
    }
  }
  WINDOWS.forEach(([x, y], k) => { const n = y - x + 1; if (W >= n) for (let i = 0; i < b - a; i++) { const hi = (i + PAD + y + 1) * w, lo = (i + PAD + x) * w - n; let m = -1e9; for (let j = n; j <= W; j++) { const v = D[hi + j] - D[lo + j]; if (v > m) m = v; } out[k][i] = m / n; } });
  return out;
}

// the cues for every moment that could be the start of song s, whose music is surely under way by `under`
export function cues(gig, refs, own, snd, s, prev) {
  const N = gig.n, F = FPS, named = s.sure && s.matched, under = named ? s.matched[0] : s.start + 20;
  const a = Math.max(0, Math.round(Math.min(under - 90, s.start - 25) * F)), b = Math.min(N, Math.round((under + 40) * F)), n = b - a, H = Math.min(n, Math.round((under + (named ? 6 : 25)) * F) - a);
  if (n < 50 || H < 4) return null;
  // the song's own music: its recording, and the rest of it as played tonight; against what any other song would give
  const x = Math.round((under + 15) * F), y = Math.min(N, Math.round(Math.min(s.end - 5, under + 180) * F)), mine = [];
  if (named) own.R.forEach((r, i) => { if (refs[i].song === s.song) mine.push(fits(own, a, b, transpose(r, s.rot || 0), 0, r.n)); }); if (y - x > 40) mine.push(fits(own, a, b, own.G, x, y, 24));
  const rest = own.R.filter((r, i) => !(named && refs[i].song === s.song) && r.n > 60), pick = rest.filter((r, i) => rest.length <= 16 || Math.floor(i * 16 / rest.length) !== Math.floor((i - 1) * 16 / rest.length)), other = pick.map(r => fits(own, a, b, r, 0, r.n));
  const like = WINDOWS.map((_, k) => Float32Array.from({ length: n }, (_, i) => { const base = other.length > 3 ? middle(other.map(o => o[k][i])) : -0.1; return mine.length ? Math.max(...mine.map(m => m[k][i])) - base : 0; }));
  // music of another kind (an opening on drums, say) is not held against a start
  const body = new Float32Array(n); for (let i = Math.min(H, n) - 1, c = 0; i >= 0; i--) { const v = clamp(like[0][i] - 0.45, -1, 1); c += v < 0 ? v * (1 - clamp(snd.wide[a + i] / 3, 0, 1)) : v; body[i] = c / 10; }
  const S = gig.sound, low = Float64Array.from({ length: n }, (_, i) => { const p = (a + i) * SND, l = Math.max(-30, snd.level[a + i]); return 10 * Math.log10(1e-9 + 10 ** ((l + S[p + 1]) / 10) + 10 ** ((l + S[p + 2]) / 10) + 10 ** ((l + S[p + 3]) / 10)); });
  const deep = middle(low.subarray(Math.min(n - 20, H))), jolt = Float64Array.from({ length: n }, (_, i) => S[(a + i) * SND + 12]), calm = middle(jolt), C = sum(low), T = new Float64Array((n + 1) * DIM);
  for (let i = 0; i < n * DIM; i++) T[i + DIM] = T[i] + own.G.f[a * DIM + i];
  const turn = i => { if (i < 4 || i >= n - 6) return 0; let u = 1e-9, v = 1e-9, w = 0; for (let d = 0, p = i * DIM; d < DIM; d++) { const g = T[p + d] - T[p - 4 * DIM + d], h = T[p + 6 * DIM + d] - T[p + d]; u += g * g; v += h * h; w += g * h; } return 1 - w / Math.sqrt(u * v); };
  const TW = 10 * F, tone = Float64Array.from({ length: n }, (_, i) => { const p = (a + i) * SND, l = Math.max(-30, snd.level[a + i]), w = k => 10 ** ((l + S[p + k]) / 10); return Math.log10((1e-4 + w(1) + w(2) + w(3)) / (1e-4 + w(4) + w(5))); }), A = sum(tone), Q = sum(tone.map(x => x * x));
  const tilt = i => { const x = Math.max(0, i - TW), y = Math.min(n, i + TW), u = Math.max(1, i - x), v = Math.max(1, y - i), p = (A[i] - A[x]) / u, q = (A[y] - A[i]) / v; return clamp((q - p) / Math.sqrt((Math.max(0, (Q[i] - Q[x]) / u - p * p) + Math.max(0, (Q[y] - Q[i]) / v - q * q)) / 2 + 0.02), -4, 4) / 2; };
  let told = () => 0;
  if (named) {
    const [g0, g1] = s.matched, [r0, r1] = s.ref, est = g0 - r0 * clamp((g1 - g0) / Math.max(1, r1 - r0), 0.93, 1.07), near = 0.7 * Math.exp(-r0 / 40), before = (t, c, l) => t < c ? Math.exp((t - c) / l) / l : 0, bump = (t, c) => Math.exp(-Math.abs(t - c) / 2) / 4;
    told = t => Math.log(1 + 1800 * (near * bump(t, est + 1.5) + (1 - near) * ((r0 < 40 ? 0.45 * before(t, est + 4.5, 15) : 0) + 0.35 * before(t, g0 + 2, 15) + 0.2 * bump(t, g0 + 1))));
  }
  const from = prev ? Math.max(prev.start + 20, Math.min(prev.sure && prev.matched ? prev.matched[1] - 8 : prev.start + 20, s.start - 10)) : 0, out = [];
  const lo = Math.max(0, Math.round((Math.max(from, a / F) - 20) * F)), hi = Math.min(N, Math.round((under + 70) * F)), at = a - lo, e = Math.round(under * F) - lo, beat = gig.beat ? pace(gig.beat, lo, hi, e) : Array(Math.max(0, hi - lo)).fill(0);
  const odds = beat.map((r, i) => { const l = clamp((like[0][i - at] ?? 0) - 0.45, -1, 1), u = Math.max(0, r); return ODDS[0] * l + ODDS[1] * r + ODDS[2] * Math.max(0, l) + ODDS[3] * Math.max(0, r - 0.45) + ODDS[4] * l * u + ODDS[5]; });
  const run = sum(odds.map(x => clamp(x, -3, 3))), song = sum(odds.map(x => 1 / (1 + Math.exp(-clamp(x, -6, 6))))), M = beat.length, share = (x, y) => { x = clamp(x, 0, M); y = clamp(y, 0, M); return (song[y] - song[x]) / Math.max(1, y - x); };
  for (let i = 0; i < H; i++) {
    const t = (a + i) / F; if (t < from) continue; const j = Math.max(0, i - 2), was = i ? (C[i] - C[j]) / (i - j) : -30, k = i + at, room = 1 - share(k - 8, k - 1);
    out.push({ t, body: body[i], run: (run[clamp(e, 0, M)] - run[clamp(Math.min(k, e), 0, M)]) / 10, edge: room * share(k + 1, k + 9), pace: (beat[k + 8] ?? 0) - (beat[k - 8] ?? 0), step: like[1][i] - like[2][i], dip: clamp((deep - 3 - was) / 10, 0, 1.2), hit: jolt[i] - calm, turn: turn(i), tilt: tilt(i), told: told(t), first: Math.exp(-Math.abs(t - s.start)) });
  }
  return Object.assign(out, { a, like: like[0] });
}

// how well the strokes of the twelve seconds round each frame lo..hi repeat the way the song's do from frame e on: the likeness
// of their repeats at every distance from 0.3 to 4 seconds, over three bands (a little blurred, as no band keeps perfect time)
const NEAR = 3, FAR = 41, HALF = 60, L = FAR - NEAR;
const BLUR = Array.from({ length: L }, (_, g) => { const w = Array.from({ length: L }, (_, h) => Math.exp(-0.5 * ((g - h) / (0.05 * (g + NEAR) + 0.3)) ** 2)), t = w.reduce((x, y) => x + y); return w.map(x => x / t); });
function pace(beat, lo, hi, e) {
  const n = hi - lo, K = 3 * L, A = new Float64Array(n * K), own = new Float64Array(K), x = new Float64Array(2 * HALF), r = new Float64Array(L), looks = beat.length / 3, p0 = Math.round(lo / FPS * LOOKS);
  for (let i = 0; i < n; i++) for (let b = 0; b < 3; b++) {
    const c = p0 + Math.round(i / FPS * LOOKS), at = i * K + b * L; let m = 0, z = 1e-6, all = 0;
    for (let k = 0; k < 2 * HALF; k++) { const p = c - HALF + k; m += x[k] = p >= p0 && p < looks ? Math.min(0.6, beat[p * 3 + b]) : 0; } m /= 2 * HALF;
    for (let k = 0; k < 2 * HALF; k++) { x[k] -= m; z += x[k] * x[k]; }
    for (let g = NEAR; g < FAR; g++) { let v = 0; for (let k = g; k < 2 * HALF; k++) v += x[k] * x[k - g]; r[g - NEAR] = v / z * (2 * HALF / (2 * HALF - g)); }
    for (let g = 0; g < L; g++) { let v = 0; for (let h = 0; h < L; h++) v += BLUR[g][h] * r[h]; all += A[at + g] = v; }
    for (let g = 0; g < L; g++) A[at + g] -= all / L;
  }
  for (let i = Math.min(n - 1, e + 4); i < n; i++) for (let g = 0; g < K; g++) own[g] += A[i * K + g];
  const long = own.reduce((s, q) => s + q * q, 1e-12);
  return Array.from({ length: n }, (_, i) => { let u = 1e-6, w = 0; for (let g = 0; g < K; g++) { const p = A[i * K + g]; u += p * p; w += p * own[g]; } return w / Math.sqrt(u * long); });
}

// weigh them up: the likeliest start, and how much of the second opinion's chance lies within three seconds of it
export function weigh(list, w = WEIGHTS, second = SECOND) {
  const score = w => { const v = list.map(c => { let s = 0; for (const k in w) s += w[k] * c[k]; return s; }), top = Math.max(...v); return v.map(x => Math.exp(x - top)); };
  const t = list[score(w).indexOf(1)].t, p = score(second), all = p.reduce((x, y) => x + y, 0); return { start: t, chance: list.reduce((x, c, k) => x + (Math.abs(c.t - t) <= 3 ? p[k] : 0), 0) / all };
}

// move each song's start to the likeliest moment, and say which to check
export function starts(gig, refs, own, snd, songs, w = WEIGHTS) {
  if (!gig.sound || !own?.R) return songs;
  const was = songs.map(s => ({ ...s }));
  songs.forEach((s, k) => {
    const list = cues(gig, refs, own, snd, was[k], was[k - 1]); if (!list?.length) return;
    const { start, chance } = weigh(list, w), p = songs[k - 1]; s.first = s.start; s.start = Math.max(p ? p.start + 1 : 0, Math.min(start, s.end - 5)); s.chance = +chance.toFixed(2); s.check = chance < DOUBT;
    if (p && p.end > s.start) p.end = s.start;
  });
  return songs;
}
