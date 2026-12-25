// The ear, part 2: line a whole gig up against every known song at once.
// Each song may have several reference recordings. A path walks forward through the gig and a
// reference together (from half to double speed), may drop bars or jump elsewhere in the song at a cost,
// and scores only where the harmony agrees clearly better than it does with the songs in general.
import { FPS, DIM, prepare, transpose } from './features.js';

export const KEYS = [0, -1, 1, -2, 2, -3, 3];   // semitones up or down a band might play a song
export const DEFAULTS = {
  bias: 1.3, clip: [-2.5, 3], jump: 30, stay: 2, skew: 1.5, open: 12, minLen: 40, rots: [0], rotCost: 20, home: 0, rival: 1.5,
};

// gig: features; refs: [{song, feat}] -> per reference and key, best local path ending at each gig frame.
// parts limits the listening to some stretches of the gig, [[from, to], ...] in frames.
export function align(gig, refs, opt = {}, progress = () => {}, parts = null, known = null) {
  const o = { ...DEFAULTS, ...opt }, G = known?.G || prepare(gig, o), n = G.n, R = known?.R || refs.map(r => prepare(r.feat, o));
  const { limit, scale } = known || background(G, R, o), out = [];
  refs.forEach((ref, k) => {
    for (const rot of o.rots) out.push({ ref: k, song: ref.song, rot, ...walk(G, transpose(R[k], rot), limit, scale, o, parts || [[0, n]]) });
    progress((k + 1) / refs.length);
  });
  return { n, tracks: out, opt: o, G, R, limit, scale };
}

// what a typical reference frame, in whichever key fits best, scores against each gig frame: the bar
// a match has to clear, and the spread to measure it by
export function background(G, R, o) {
  const n = G.n, limit = new Float32Array(n).fill(-1e9), scale = new Float32Array(n);
  const mean = new Float64Array(DIM), cov = new Float64Array(DIM * DIM); let cnt = 0;
  for (const r of R) for (let j = 0; j < r.n; j++) {
    cnt++; const f = r.f.subarray(j * DIM, j * DIM + DIM);
    for (let a = 0; a < DIM; a++) { mean[a] += f[a]; for (let b = 0; b <= a; b++) cov[a * DIM + b] += f[a] * f[b]; }
  }
  for (let a = 0; a < DIM; a++) mean[a] /= cnt || 1;
  for (let a = 0; a < DIM; a++) for (let b = 0; b <= a; b++) cov[b * DIM + a] = cov[a * DIM + b] = cov[a * DIM + b] / (cnt || 1) - mean[a] * mean[b];
  const q = new Float64Array(DIM);
  for (const rot of KEYS) for (let i = 0; i < n; i++) {
    for (let d = 0; d < DIM; d++) q[d] = G.f[i * DIM + d - d % 12 + (d % 12 + rot + 12) % 12];   // gig moved down = songs moved up
    let m = 0, v = 0; for (let a = 0; a < DIM; a++) { m += q[a] * mean[a]; let s = 0; for (let b = 0; b < DIM; b++) s += cov[a * DIM + b] * q[b]; v += s * q[a]; }
    const sd = Math.sqrt(Math.max(1e-4, v)), l = m + o.bias * sd; if (l > limit[i]) { limit[i] = l; scale[i] = 1 / sd; }
  }
  return { limit, scale };
}

export function walk(G, r, limit, scale, o, parts, before = 1e9) {     // before: only look at reference frames up to i - before
  const n = G.n, m = r.n, W = m + 2;
  // three rolling rows of score, gig start frame, reference start frame
  let s0 = new Float32Array(W), s1 = new Float32Array(W), s2 = new Float32Array(W);
  let a0 = new Int32Array(W), a1 = new Int32Array(W), a2 = new Int32Array(W);
  let b0 = new Int32Array(W), b1 = new Int32Array(W), b2 = new Int32Array(W);
  const score = new Float32Array(n), start = new Int32Array(n), rs = new Int32Array(n), re = new Int32Array(n);
  const sk = o.skew, [cl, ch] = o.clip, gf = G.f, rf = r.f;
  for (const [from, to] of parts) { let top = 0, tj = 0; s1.fill(0); s2.fill(0);
  for (let i = from; i < to; i++) {
    const js = top - o.jump, ja = a1[tj], jb = b1[tj], mu = limit[i], iv = scale[i];
    let nt = 0, nj = 0;
    const stop = before < 1e9 ? Math.min(m, Math.max(0, i - from - before)) : m; if (stop < m) s0.fill(0, stop + 2);
    for (let j = 0; j < stop; j++) {
      let c = 0; for (let d = 0, p = i * DIM, q = j * DIM; d < DIM; d += 4) c += gf[p + d] * rf[q + d] + gf[p + d + 1] * rf[q + d + 1] + gf[p + d + 2] * rf[q + d + 2] + gf[p + d + 3] * rf[q + d + 3];
      c = (c - mu) * iv; c = c < cl ? cl : c > ch ? ch : c;
      const J = j + 2;                                   // row index; J-1, J-2 are earlier in the song
      let s = s1[J - 1], a = a1[J - 1], b = b1[J - 1];
      const f = s1[J - 2] - sk, g = s2[J - 1] - sk;       // twice or half the recording's speed: costs a little
      if (f > s) { s = f; a = a1[J - 2]; b = b1[J - 2]; }
      if (g > s) { s = g; a = a2[J - 1]; b = b2[J - 1]; }
      const h = s1[J] - o.stay; if (h > s) { s = h; a = a1[J]; b = b1[J]; }
      if (js > s) { s = js; a = ja; b = jb; }
      if (s <= 0) { s = 0; a = i; b = j; }
      s += c; if (s < 0) s = 0;
      s0[J] = s; a0[J] = a; b0[J] = b;
      if (s > nt) { nt = s; nj = J; }
    }
    score[i] = nt; start[i] = nt ? a0[nj] : i; rs[i] = nt ? b0[nj] : 0; re[i] = nj - 2; top = nt; tj = nj;
    let t = s2; s2 = s1; s1 = s0; s0 = t; t = a2; a2 = a1; a1 = a0; a0 = t; t = b2; b2 = b1; b1 = b0; b0 = t;
  } }
  return { score, start, rs, re };
}

// choose the set of non-overlapping stretches with the highest total
export function segment(al) {
  const { n, tracks, opt: o } = al, cost = r => r === o.home ? 0 : o.rotCost, best = new Float64Array(n + 1), pick = new Array(n + 1).fill(null);
  for (let i = 1; i <= n; i++) {
    best[i] = best[i - 1];
    for (const t of tracks) {
      const s = t.score[i - 1], a = t.start[i - 1]; if (i - a < o.minLen || s < o.open) continue;
      const v = best[a] + s - o.open - cost(t.rot); if (v > best[i] + 1e-6) { best[i] = v; pick[i] = { t, a, i }; }
    }
  }
  const segs = [];
  for (let i = n; i > 0;) { const p = pick[i]; if (p && best[i] > best[i - 1]) { segs.push(p); i = p.a; } else i--; }
  return segs.reverse().map(({ t, a, i }) => {
    // the best any other song does over the same stretch, for confidence: a name must beat it by half as much again
    const rival = {}; for (const u of tracks) if (u.song !== t.song) { let b = 0; for (let k = a + 1; k < i; k++) { const s = u.start[k] >= a - 4 ? u.score[k] - cost(u.rot) : 0; if (s > b) b = s; } if (b > (rival[u.song] || 0)) rival[u.song] = b; }
    const own = t.score[i - 1] - cost(t.rot), rv = Object.entries(rival).sort((x, y) => y[1] - x[1]).slice(0, 3);
    return { song: t.song, ref: t.ref, rot: t.rot, a, b: i, start: a / FPS, end: i / FPS, refStart: t.rs[i - 1] / FPS, refEnd: t.re[i - 1] / FPS, score: own, rivals: rv, margin: own - o.rival * (rv[0]?.[1] || 0) };
  });
}

// Does one stretch of the gig play the same music as another? Songs repeat themselves; two songs by one band seldom
// match each other. The best path of [c, d) through [a, b), in frames, on the same scale as a match to a recording.
export function repeats(own, a, b, c, d) {
  const cap = 300 * FPS; a = Math.max(a, b - cap); d = Math.min(d, c + cap); if (b - a < 8 || d - c < 8) return 0;
  const w = walk(own.G, { n: b - a, f: own.G.f.subarray(a * DIM, b * DIM) }, own.limit, own.scale, own.opt, [[c, d]]); let m = 0; for (let i = c; i < d; i++) if (w.score[i] > m) m = w.score[i]; return m;
}

// Where one stretch of the gig comes round again: [[from, to] of the first time, [from, to] of the second, score]
export function echoes(own, a, b, least = 25) {
  const w = walk(own.G, { n: b - a, f: own.G.f.subarray(a * DIM, b * DIM) }, own.limit, own.scale, { ...own.opt, jump: 1e6 }, [[a, b]], 20 * FPS), out = [];
  for (let i = b - 1; i > a; i--) if (w.score[i] >= least && w.score[i] >= w.score[i - 1] && (i + 1 >= b || w.score[i] > w.score[i + 1])) { const p = out.at(-1); if (p && p.s1 === w.start[i] && p.score >= w.score[i]) continue; out.push({ r0: a + w.rs[i], r1: a + w.re[i], s1: w.start[i], e1: i, score: w.score[i] }); }
  return out;
}
