// The ear, part 3: where there is music at all. A small straight-line classifier over the sound
// descriptors (how it sits against the gig's own loud parts), then the likeliest on/off sequence.
import { FPS, SND } from './features.js';
// weights: test/train.py, from simulated gigs. wide = 1 s mean, 4 s mean, 4 s spread, floor; near = 0.5 s mean
export const MODEL = /*MODEL*/{"wide":{"c":[0.0192,0.0501,0.0555,-0.0451,-0.0447,-0.0194,0.0137,-0.2502,-0.4038,3.3516,-0.1915,-0.4999,0.9312,1.5513,0.0529,0.0714,0.0739,-0.0871,-0.0657,-0.0223,0.0063,-0.6809,1.8121,6.157,-2.3436,-0.9464,1.1548,2.0106,-0.0866,0.0397,-0.0641,0.1079,-0.0408,0.0015,-0.1603,-1.9148,-19.4987,-9.3233,-3.2186,-0.6502,0.0537,2.4922,-0.0829],"k":5.972},"near":{"c":[0.1071,0.1084,0.1478,-0.0595,-0.069,-0.0383,-0.0205,1.0153,-6.9607,3.9962,-0.7314,-1.081,1.2788,5.3035],"k":3.033}}/*END*/;
const clamp = (x, m) => x < -m ? -m : x > m ? m : x;

export function describe(gig) {
  if (!gig.sound) {   // features made before the descriptors existed: loudness has to do
    const v = Float32Array.from(gig.level), top = [...v].sort((a, b) => a - b)[(gig.n * 0.8) | 0] ?? 0, w = v.map(x => clamp((x - top + 9) / 2, 3)); return { n: gig.n, wide: w, near: w, level: v.map(x => x - top) };
  }
  const n = gig.n, K = SND, X = Float64Array.from(gig.sound), col = [...gig.level].sort((a, b) => a - b), mid = col[n >> 1];
  // the gig's own typical music: the middle value over its louder half
  const loud = []; for (let i = 0; i < n; i++) if (gig.level[i] > mid) loud.push(i);
  for (let k = 0; k < K; k++) { const v = loud.map(i => X[i * K + k]).sort((a, b) => a - b), m = v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : 0; for (let i = 0; i < n; i++) { X[i * K + k] -= m; if (!k && X[i * K] < -40) X[i * K] = -40; } }
  const c = new Float64Array((n + 1) * K), q = new Float64Array((n + 1) * K);
  for (let i = 0; i < n * K; i++) { c[i + K] = c[i] + X[i]; q[i + K] = q[i] + X[i] ** 2; }
  const wide = new Float32Array(n), near = new Float32Array(n), level = new Float32Array(n), M = MODEL;
  for (let i = 0; i < n; i++) {
    const w = r => [Math.max(0, i - r) * K, Math.min(n, i + r + 1) * K], [a1, b1] = w(1), [a2, b2] = w(2), [a8, b8] = w(8); let s = M.wide.k, t = M.near.k;
    for (let k = 0; k < K; k++) {
      const m2 = (c[b2 + k] - c[a2 + k]) * K / (b2 - a2), m8 = (c[b8 + k] - c[a8 + k]) * K / (b8 - a8), v = Math.sqrt(Math.max(0, (q[b8 + k] - q[a8 + k]) * K / (b8 - a8) - m8 * m8));
      s += M.wide.c[k] * m2 + M.wide.c[K + k] * m8 + M.wide.c[2 * K + k] * v; if (!k) s += M.wide.c[3 * K] * Math.min(0, m2 + 6);
      t += M.near.c[k] * (c[b1 + k] - c[a1 + k]) * K / (b1 - a1);
    }
    wide[i] = s; near[i] = t; level[i] = X[i * K];
  }
  return { n, wide, near, level };
}

// stretches of music, [from, to) in frames, by the likeliest on/off sequence
export function stretches(d, { cost = 6, cap = 3, mix = 0.5, tilt = 0 } = {}) {
  const n = d.n, e = Float32Array.from({ length: n }, (_, i) => clamp(d.wide[i] * mix + d.near[i] * (1 - mix) + tilt, cap)), from = new Uint8Array(2 * n);
  let on = 0, off = 0;
  for (let i = 0; i < n; i++) {
    const a = off - cost > on, b = on - cost > off, p = a ? off - cost : on, q = b ? on - cost : off;
    from[2 * i] = b ? 1 : 0; from[2 * i + 1] = a ? 0 : 1; on = p + e[i]; off = q - e[i];
  }
  const st = new Uint8Array(n); for (let i = n - 1, s = on > off ? 1 : 0; i >= 0; i--) { st[i] = s; s = from[2 * i + s]; }
  const out = []; for (let i = 0; i < n; i++) if (st[i]) { if (!i || !st[i - 1]) out.push([i, i]); out.at(-1)[1] = i + 1; }
  return { list: out, e };
}
