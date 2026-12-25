// The ear, part 1: turn audio into harmony features a phone in a loud room can't easily hide.
// Input is mono audio at RATE; output is FPS frames a second of 24 numbers: 12 pitch classes from
// the middle of the spectrum and 12 from the bass, tuning-corrected and flattened so that a boomy
// room or a thin phone microphone changes them as little as possible.
export const RATE = 11025, FPS = 2, DIM = 24;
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
    this.spec = []; this.rms = [];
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
    this.spec.push(o); this.rms.push(Math.sqrt(e / N));
  }
  finish() {
    this.push(new Float32Array(N / 2));
    return assemble(this.spec, this.rms, this.S, this.nb);
  }
}

function assemble(spec, rms, S, nb) {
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
  const per = RATE / HOP / FPS, n = Math.max(1, Math.floor(T / per)), f = new Float32Array(n * DIM), level = new Float32Array(n);
  const semi = HI - LO, row = new Float32Array(semi);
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
    for (let m = 0; m < semi; m++) {
      const midi = LO + m, pc = midi % 12;
      const mid = Math.exp(-(((midi - 66) / 13) ** 2)), low = Math.exp(-(((midi - 43) / 7) ** 2));
      f[i * DIM + pc] += row[m] * mid; f[i * DIM + 12 + pc] += row[m] * low;
    }
  }
  return { n, f, level, tune: tune / S };
}

export function extract(audio) { const e = new Extractor(); e.push(audio); return e.finish(); }

// Smooth over a few frames, take out each half's running average (what never changes says nothing
// about the song) and scale each half to unit length. rot shifts the pitch classes.
export function prepare(feat, { smooth = 2, w = [0.6, 0.4], rot = 0 } = {}) {
  const { n, f } = feat, out = new Float32Array(n * DIM), v = new Float64Array(12);
  for (let i = 0; i < n; i++) for (let h = 0; h < 2; h++) {
    v.fill(0);
    for (let k = Math.max(0, i - smooth); k <= Math.min(n - 1, i + smooth); k++) {
      const g = 1 - Math.abs(k - i) / (smooth + 1);
      for (let c = 0; c < 12; c++) v[c] += g * f[k * DIM + h * 12 + c];
    }
    let m = 0, s = 0; for (let c = 0; c < 12; c++) m += v[c] / 12;
    for (let c = 0; c < 12; c++) { v[c] -= m; s += v[c] ** 2; }
    s = Math.sqrt(w[h]) / Math.sqrt(s + 1e-9);
    for (let c = 0; c < 12; c++) out[i * DIM + h * 12 + (c + rot + 12) % 12] = v[c] * s;
  }
  return { n, f: out };
}
