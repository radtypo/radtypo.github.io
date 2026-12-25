// The ear, part 2: line a whole gig up against every known song at once.
// Each song may have several reference recordings. A path walks forward through the gig and a
// reference together (from half to double speed), may drop bars or jump elsewhere in the song at a cost,
// and scores only where the harmony agrees better than it does with the songs in general.
import { FPS, DIM, prepare } from './features.js';

export const DEFAULTS = {
  smooth: 2, bias: 1.0, clip: [-2.5, 3], jump: 14, stay: 1.2, open: 12, minLen: 40, rots: [0], rotCost: 10,
};

// gig: features; refs: [{song, feat}] -> per reference, best local path ending at each gig frame
export function align(gig, refs, opt = {}, progress = () => {}) {
  const o = { ...DEFAULTS, ...opt }, G = prepare(gig, o), n = G.n;
  const R = refs.map(r => prepare(r.feat, o));
  // what a typical reference frame scores against each gig frame: mean and spread over all songs
  const mean = new Float64Array(n), sq = new Float64Array(n); let cnt = 0;
  for (const r of R) for (let j = 0; j < r.n; j += 7) {
    cnt++;
    for (let i = 0; i < n; i++) { let s = 0; for (let d = 0, a = i * DIM, b = j * DIM; d < DIM; d++) s += G.f[a + d] * r.f[b + d]; mean[i] += s; sq[i] += s * s; }
  }
  const sd = new Float64Array(n);
  for (let i = 0; i < n; i++) { mean[i] /= cnt; sd[i] = Math.sqrt(Math.max(1e-4, sq[i] / cnt - mean[i] ** 2)); }
  const out = [];
  refs.forEach((ref, k) => {
    for (const rot of o.rots) {
      const r = rot ? prepare(ref.feat, { ...o, rot }) : R[k];
      out.push({ ref: k, song: ref.song, rot, ...walk(G, r, mean, sd, o) }); 
    }
    progress((k + 1) / refs.length);
  });
  return { n, tracks: out, opt: o };
}

function walk(G, r, mean, sd, o) {
  const n = G.n, m = r.n, W = m + 2;
  // three rolling rows of score, gig start frame, reference start frame
  let s0 = new Float32Array(W), s1 = new Float32Array(W), s2 = new Float32Array(W);
  let a0 = new Int32Array(W), a1 = new Int32Array(W), a2 = new Int32Array(W);
  let b0 = new Int32Array(W), b1 = new Int32Array(W), b2 = new Int32Array(W);
  const score = new Float32Array(n), start = new Int32Array(n), rs = new Int32Array(n), re = new Int32Array(n);
  let top = 0, tj = 0;
  const [cl, ch] = o.clip, gf = G.f, rf = r.f;
  for (let i = 0; i < n; i++) {
    const js = top - o.jump, ja = a1[tj], jb = b1[tj], mu = mean[i] + o.bias * sd[i], iv = 1 / sd[i];
    let nt = 0, nj = 0;
    for (let j = 0; j < m; j++) {
      let c = 0; for (let d = 0, p = i * DIM, q = j * DIM; d < DIM; d += 4) c += gf[p + d] * rf[q + d] + gf[p + d + 1] * rf[q + d + 1] + gf[p + d + 2] * rf[q + d + 2] + gf[p + d + 3] * rf[q + d + 3];
      c = (c - mu) * iv; c = c < cl ? cl : c > ch ? ch : c;
      const J = j + 2;                                   // row index; J-1, J-2 are earlier in the song
      let s = s1[J - 1], a = a1[J - 1], b = b1[J - 1];
      if (s1[J - 2] > s) { s = s1[J - 2]; a = a1[J - 2]; b = b1[J - 2]; }
      if (s2[J - 1] > s) { s = s2[J - 1]; a = a2[J - 1]; b = b2[J - 1]; }
      const h = s1[J] - o.stay; if (h > s) { s = h; a = a1[J]; b = b1[J]; }
      if (js > s) { s = js; a = ja; b = jb; }
      if (s <= 0) { s = 0; a = i; b = j; }
      s += c; if (s < 0) s = 0;
      s0[J] = s; a0[J] = a; b0[J] = b;
      if (s > nt) { nt = s; nj = J; }
    }
    score[i] = nt; start[i] = nt ? a0[nj] : i; rs[i] = nt ? b0[nj] : 0; re[i] = nj - 2; top = nt; tj = nj;
    let t = s2; s2 = s1; s1 = s0; s0 = t; t = a2; a2 = a1; a1 = a0; a0 = t; t = b2; b2 = b1; b1 = b0; b0 = t;
  }
  return { score, start, rs, re };
}

// choose the set of non-overlapping stretches with the highest total
export function segment(al) {
  const { n, tracks, opt: o } = al, best = new Float64Array(n + 1), pick = new Array(n + 1).fill(null);
  for (let i = 1; i <= n; i++) {
    best[i] = best[i - 1];
    for (const t of tracks) {
      const s = t.score[i - 1], a = t.start[i - 1]; if (i - a < o.minLen || s < o.open) continue;
      const v = best[a] + s - o.open - (t.rot ? o.rotCost : 0); if (v > best[i] + 1e-6) { best[i] = v; pick[i] = { t, a, i }; }
    }
  }
  const segs = [];
  for (let i = n; i > 0;) { const p = pick[i]; if (p && best[i] > best[i - 1]) { segs.push(p); i = p.a; } else i--; }
  return segs.reverse().map(({ t, a, i }) => {
    // the best any other song does over the same stretch, for confidence
    const rival = {}; for (const u of tracks) if (u.song !== t.song) { let b = 0; for (let k = a + 1; k < i; k++) { const s = u.start[k] >= a - 4 ? u.score[k] : 0; if (s > b) b = s; } if (b > (rival[u.song] || 0)) rival[u.song] = b; }
    const rv = Object.entries(rival).sort((x, y) => y[1] - x[1]).slice(0, 3);
    return { song: t.song, ref: t.ref, rot: t.rot, a, b: i, start: a / FPS, end: i / FPS, refStart: t.rs[i - 1] / FPS, refEnd: t.re[i - 1] / FPS, score: t.score[i - 1], rivals: rv, margin: t.score[i - 1] - (rv[0]?.[1] || 0) };
  });
}
