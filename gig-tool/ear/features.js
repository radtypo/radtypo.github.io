// The ear, part 1: turn audio into harmony features a phone in a loud room can't easily hide.
// Input is mono audio at RATE; output is FPS frames a second of 24 numbers: two "views" of the 12
// pitch classes, each a fixed mix of seven octave-wide bands. The mix (VIEWS) was learned from pairs of
// recordings of the same song (demo against release, clean and through a simulated loud room): it keeps
// what two versions share and drops what a room, a phone or another arrangement changes. It treats all
// twelve keys alike, so it knows nothing about any particular song.
export const RATE = 11025, FPS = 2, DIM = 24, SND = 14;
const BANDS = [[36, 5], [45, 6], [54, 6], [63, 6], [72, 6], [81, 6], [91, 6]];   // centre and width, in midi notes
const VIEWS = [
  [[-170, -148, -47, 193, -18, 4, 201, 4, -18, 193, -47, -148],
   [-1000, -259, 72, 544, -308, -4, 475, 11, -141, 864, -449, 194],
   [-609, -266, 338, 103, -177, -182, 271, -52, 199, 319, -275, 332],
   [-511, -126, 461, 99, -108, -227, 17, -5, 60, 120, -196, 416],
   [-393, 37, 168, 38, -23, 64, -166, 170, -132, 45, -180, 372],
   [-154, -21, 67, 20, 63, 28, -30, 101, -36, 1, -130, 91],
   [-20, 58, -55, 40, 68, 13, -52, 11, -70, -30, 5, 32]],
  [[-94, 16, -169, 94, 30, 183, -214, 183, 30, 94, -169, 16],
   [190, 41, 102, -309, 326, 169, -814, 44, 768, -363, 525, -677],
   [-36, 296, -117, 394, -204, 337, -299, 92, -367, 33, -242, 113],
   [129, 130, 179, 200, -88, 126, -32, -167, -620, -196, -110, 450],
   [146, -180, 78, -151, 191, -7, 12, -191, -138, -310, -96, 646],
   [-117, -149, 173, -32, 251, 13, -117, -5, -194, -142, -90, 409],
   [-60, -43, -4, -248, 217, -109, -157, 390, -45, -87, -40, 186]]];   // view, band, semitones up
const N = 4096, HOP = 1103, LO = 28, HI = 100;   // midi range (E1 to E7), ten looks a second

function fft(re, im, cos, sin) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0, q = 0; k < h; k++, q += st) {
      const a = i + k, b = a + h, c = cos[q], s = sin[q];
      const r = re[b] * c + im[b] * s, m = im[b] * c - re[b] * s;
      re[b] = re[a] - r; im[b] = im[a] - m; re[a] += r; im[a] += m;
    }
  }
}

// Streaming extractor: push() audio in any chunk size, then finish().
export class Extractor {
  constructor() {
    this.win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N));
    this.sin = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin(2 * Math.PI * i / N));
    this.buf = new Float32Array(N); this.fill = N / 2;       // centred frames
    this.spec = []; this.rms = []; this.high = [];
    // a fine log-frequency map, five steps a semitone, so tuning can be fixed afterwards
    this.S = 5; this.nb = (HI - LO) * this.S;
    this.map = [];
    for (let b = 0; b < this.nb; b++) {
      const f = m => 440 * 2 ** ((m - 69) / 12) * N / RATE, m = LO + b / this.S;
      this.map.push([f(m - 0.1), f(m + 0.1), f(m)]);
    }
  }
  push(x) {
    let p = 0;
    while (p < x.length) {
      const n = Math.min(N - this.fill, x.length - p);
      this.buf.set(x.subarray(p, p + n), this.fill); this.fill += n; p += n;
      if (this.fill === N) { this.frame(); this.buf.copyWithin(0, HOP); this.fill = N - HOP; }
    }
  }
  frame() {
    const re = new Float64Array(N), im = new Float64Array(N); let e = 0;
    for (let i = 0; i < N; i++) { re[i] = this.buf[i] * this.win[i]; e += this.buf[i] ** 2; }
    fft(re, im, this.cos, this.sin);
    const mag = this.mag || (this.mag = new Float32Array(N / 2));
    for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    const o = new Float32Array(this.nb);
    for (let b = 0; b < this.nb; b++) {
      const [a, z, c] = this.map[b];
      if (z - a < 1.5) { const i = c | 0, t = c - i; o[b] = mag[i] * (1 - t) + mag[i + 1] * t; }
      else { let s = 0, k = 0; for (let i = Math.ceil(a); i <= z; i++) { s += mag[i]; k++; } o[b] = k ? s / k : mag[Math.round(c)]; }
    }
    let h = 0; for (let i = 980; i < 2040; i++) h += mag[i] ** 2;      // what lies above the note range
    this.spec.push(o); this.rms.push(Math.sqrt(e / N)); this.high.push(h);
  }
  finish() {
    this.push(new Float32Array(N / 2));
    return assemble(this.spec, this.rms, this.S, this.nb, this.high);
  }
}

function assemble(spec, rms, S, nb, high) {
  const T = spec.length, oct = 6 * S;
  // flatten: log level minus its surroundings half an octave each side; keep only what stands out
  const flat = spec.map(o => {
    const l = new Float32Array(nb), c = new Float64Array(nb + 1), r = new Float32Array(nb);
    for (let b = 0; b < nb; b++) { l[b] = Math.log(1e-6 + o[b]); c[b + 1] = c[b] + l[b]; }
    for (let b = 0; b < nb; b++) {
      const a = Math.max(0, b - oct), z = Math.min(nb, b + oct + 1);
      r[b] = Math.max(0, l[b] - (c[z] - c[a]) / (z - a));
    }
    return r;
  });
  // tuning: which fifth-of-a-semitone offset collects the most peak energy, for the whole recording
  const t = new Float64Array(S);
  for (const r of flat) for (let b = 10 * S; b < 55 * S; b++) t[b % S] += r[b] ** 2;
  let x = 0, y = 0; for (let s = 0; s < S; s++) { x += t[s] * Math.cos(2 * Math.PI * s / S); y += t[s] * Math.sin(2 * Math.PI * s / S); }
  const tune = Math.atan2(y, x) / (2 * Math.PI) * S;
  const per = RATE / HOP / FPS, n = Math.max(1, Math.floor(T / per)), B = BANDS.length, chroma = new Float32Array(n * B * 12), level = new Float32Array(n);
  const semi = HI - LO, row = new Float32Array(semi);
  const weight = BANDS.map(([c, w]) => Array.from({ length: semi }, (_, m) => Math.exp(-(((LO + m - c) / w) ** 2))));
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * per), z = Math.min(T, Math.floor((i + 1) * per)); row.fill(0); let e = 0;
    for (let k = a; k < z; k++) {
      const r = flat[k]; e += rms[k] ** 2;
      for (let m = 0; m < semi; m++) {
        let v = 0; for (let d = -1; d <= 1; d++) {
          const p = m * S + tune + d, q = Math.floor(p), u = p - q;
          if (q >= 0 && q + 1 < nb) v += (d ? 0.5 : 1) * (r[q] * (1 - u) + r[q + 1] * u);
        }
        row[m] += v;
      }
    }
    level[i] = 10 * Math.log10(1e-9 + e / Math.max(1, z - a));
    for (let b = 0, q = i * B * 12; b < B; b++, q += 12) for (let m = 0; m < semi; m++) chroma[q + (LO + m) % 12] += row[m] * weight[b][m];
  }
  return { n, f: views(chroma, n, B), level, tune: tune / S, sound: describe(spec, flat, rms, high, S, nb, n, per), beat: strokes(spec, high, S, nb) };
}

// What kind of sound it is, for telling songs from talk, applause and tuning up. SND numbers a frame:
// 0 level, 1-6 share of six bands from bass to air (dB), 7 flatness, 8 how far notes stand out,
// 9 how long they hold, 10 change from look to look, 11 unsteadiness of level, 12 biggest change, 13 pulse.
function describe(spec, flat, rms, high, S, nb, n, per) {
  const T = spec.length, out = new Float32Array(n * SND), edge = [0, 17, 32, 46, 59, 72].map(x => x * S), D = new Float32Array(T * 11), a0 = 27 * S;
  for (let k = 0; k < T; k++) {
    const o = spec[k], r = flat[k], q = flat[Math.max(0, k - 4)], u = spec[Math.max(0, k - 1)], d = k * 11, e = new Float64Array(6); let tot = 1e-9;
    for (let h = 0; h < 5; h++) { for (let b = edge[h]; b < edge[h + 1]; b++) e[h] += o[b] * o[b] * 2 ** (b / S / 12); tot += e[h]; }
    e[5] = high[k] / 12; tot += e[5];
    let lg = 0, su = 0, pk = 0, xx = 1e-9, yy = 1e-9, xy = 0, fl = 0;
    for (let b = a0; b < nb; b++) { const l = Math.log(1e-6 + o[b]); lg += l; su += o[b]; }
    for (let b = 0; b < nb; b += 2) { pk += r[b]; xx += r[b] * r[b]; yy += q[b] * q[b]; xy += r[b] * q[b]; const g = Math.log((1e-3 + o[b]) / (1e-3 + u[b])); if (g > 0) fl += g; }
    D[d] = 10 * Math.log10(1e-9 + rms[k] ** 2); for (let h = 0; h < 6; h++) D[d + 1 + h] = 10 * Math.log10(1e-4 + e[h] / tot);
    D[d + 7] = lg / (nb - a0) - Math.log(1e-6 + su / (nb - a0)); D[d + 8] = pk / nb * 2; D[d + 9] = xy / Math.sqrt(xx * yy); D[d + 10] = fl / nb * 2;
  }
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * per), z = Math.min(T, Math.floor((i + 1) * per)), m = z - a || 1, p = i * SND; let sq = 0, mx = 0;
    for (let k = a; k < z; k++) { for (let h = 0; h < 11; h++) out[p + h] += D[k * 11 + h] / m; sq += D[k * 11] ** 2 / m; mx = Math.max(mx, D[k * 11 + 10]); }
    out[p + 11] = Math.sqrt(Math.max(0, sq - out[p] ** 2)); out[p + 12] = mx;
    // pulse: how well the changes repeat after 0.3 to 1.2 seconds, over eight seconds
    const lo = Math.max(0, a - 40), hi = Math.min(T, a + 45); let mu = 0; for (let k = lo; k < hi; k++) mu += D[k * 11 + 10] / (hi - lo);
    let c0 = 1e-6, best = 0; for (let k = lo; k < hi; k++) c0 += (D[k * 11 + 10] - mu) ** 2;
    for (let g = 3; g <= 12; g++) { let c = 0; for (let k = lo; k + g < hi; k++) c += (D[k * 11 + 10] - mu) * (D[(k + g) * 11 + 10] - mu); if (c > best) best = c; }
    out[p + 13] = best / c0;
  }
  return out;
}

// strokes: how much three bands (bass, middle, air) rise from look to look, ten looks a second, for hearing a beat
export const LOOKS = RATE / HOP;
function strokes(spec, high, S, nb) {
  const T = spec.length, out = new Float32Array(T * 3), lim = 24 * S;
  for (let k = 1; k < T; k++) {
    const o = spec[k], u = spec[k - 1]; let x = 0, y = 0;
    for (let b = 0; b < nb; b++) { const g = Math.log((1e-3 + o[b]) / (1e-3 + u[b])); if (g > 0) { if (b < lim) x += g; else y += g; } }
    out[k * 3] = x / lim; out[k * 3 + 1] = y / (nb - lim); out[k * 3 + 2] = Math.max(0, Math.log((1e-3 + high[k]) / (1e-3 + high[k - 1]))) / 2;
  }
  return out;
}

// each band: smooth over three frames, take out its average, scale to unit length; then mix into the views
function views(chroma, n, B) {
  const f = new Float32Array(n * DIM), v = new Float64Array(12);
  for (let i = 0; i < n; i++) for (let b = 0; b < B; b++) {
    const at = (k, c) => k < 0 || k >= n ? 0 : chroma[(k * B + b) * 12 + c];
    let m = 0, s = 0;
    for (let c = 0; c < 12; c++) { v[c] = at(i, c) + 0.5 * (at(i - 1, c) + at(i + 1, c)); m += v[c] / 12; }
    for (let c = 0; c < 12; c++) { v[c] -= m; s += v[c] ** 2; }
    s = 1e-3 / Math.sqrt(s + 1e-9);
    for (let d = 0; d < DIM / 12; d++) for (let u = 0; u < 12; u++) { const w = VIEWS[d][b][u] * s; for (let c = 0; c < 12; c++) f[i * DIM + d * 12 + (c + u) % 12] += w * v[c]; }
  }
  return f;
}

export function extract(audio) { const e = new Extractor(); e.push(audio); return e.finish(); }

// Smooth over long stretches: take out the running average of the half minute each side (what a song shares with every
// other song in its key, or with a droning room, says nothing about which song it is), then scale each
// frame to unit length.
export function prepare(feat, { around = 60 } = {}) {
  const { n, f } = feat, out = new Float32Array(n * DIM), sum = new Float64Array(DIM); let a = 0, z = 0;
  for (let i = 0; i < n; i++) {
    for (; z < Math.min(n, i + around + 1); z++) for (let d = 0; d < DIM; d++) sum[d] += f[z * DIM + d];
    for (; a < i - around; a++) for (let d = 0; d < DIM; d++) sum[d] -= f[a * DIM + d];
    let s = 0; for (let d = 0; d < DIM; d++) { const v = f[i * DIM + d] - sum[d] / (z - a); out[i * DIM + d] = v; s += v * v; }
    s = 1 / Math.sqrt(s + 1e-9); for (let d = 0; d < DIM; d++) out[i * DIM + d] *= s;
  }
  return { n, f: out };
}
// the same frames moved up by rot semitones
export function transpose({ n, f }, rot) {
  if (!rot) return { n, f };
  const out = new Float32Array(n * DIM);
  for (let i = 0; i < n * DIM; i += 12) for (let c = 0; c < 12; c++) out[i + (c + rot + 12) % 12] = f[i + c];
  return { n, f: out };
}
