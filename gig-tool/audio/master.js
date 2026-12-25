// Levelling for a room recording made on a phone. Plain maths, no browser APIs.
//
//   LoudnessMeter   ITU-R BS.1770-4 integrated loudness and 4x true peak
//   ToneMeter       long-term octave spectrum; designEq() turns it into a gentle EQ
//   ClipDetector    flat-topped waveforms already in the source
//   SongMeasure     pass 1 over a song; planGain() works out its whole gain curve
//   SongRender      pass 2: high-pass, EQ, gain
//
// Gain is planned before any audio is changed, from a map of peaks and energy
// every 64 samples, so it can look ahead and it never reacts late or pumps.

export const HOP = 64;
const dB = x => 10 * Math.log10(Math.max(x, 1e-20)), lin = d => 10 ** (d / 20);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------- filters ----------
export class Biquad {
  constructor([b0, b1, b2, a1, a2]) { this.c = [b0, b1, b2, a1, a2]; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  run(x) { // in place
    const [b0, b1, b2, a1, a2] = this.c; let { x1, x2, y1, y2 } = this;
    for (let i = 0; i < x.length; i++) {
      const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
    }
    if (Math.abs(y1) < 1e-25) y1 = y2 = 0;
    this.x1 = x1; this.x2 = x2; this.y1 = y1; this.y2 = y2;
    return x;
  }
}
const norm = (b0, b1, b2, a0, a1, a2) => [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
export function highpass(rate, f, q = Math.SQRT1_2) {
  const w = 2 * Math.PI * f / rate, c = Math.cos(w), a = Math.sin(w) / 2 / q;
  return norm((1 + c) / 2, -1 - c, (1 + c) / 2, 1 + a, -2 * c, 1 - a);
}
function peaking(rate, f, gain, q) {
  const A = 10 ** (gain / 40), w = 2 * Math.PI * f / rate, c = Math.cos(w), a = Math.sin(w) / 2 / q;
  return norm(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A);
}
function shelf(rate, f, gain, high) {
  const A = 10 ** (gain / 40), w = 2 * Math.PI * f / rate, c = Math.cos(w) * (high ? -1 : 1), s = high ? -1 : 1;
  const a = Math.sin(w) / 2 * Math.SQRT2, r = 2 * Math.sqrt(A) * a;
  return norm(A * (A + 1 - (A - 1) * c + r), s * 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - r),
    A + 1 + (A - 1) * c + r, s * -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - r);
}
const response = ([b0, b1, b2, a1, a2], f, rate) => {
  const w = 2 * Math.PI * f / rate, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  return dB(((b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2) / ((1 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2));
};

// BS.1770 K-weighting for any sample rate (the standard only tabulates 48 kHz).
export function kWeighting(rate) {
  let K = Math.tan(Math.PI * 1681.974450955533 / rate), Q = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416, a0 = 1 + K / Q + K * K;
  const pre = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  K = Math.tan(Math.PI * 38.13547087602444 / rate); Q = 0.5003270373238773;
  const d = 1 + K / Q + K * K;
  return [pre, [1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d]];
}

// ---------- loudness ----------
// Gated loudness from 100 ms mean-square values (summed over channels).
export function gatedLoudness(e) {
  const blocks = [];
  for (let i = 0; i + 4 <= e.length; i++) { const p = (e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4; if (-0.691 + dB(p) > -70) blocks.push(p); }
  if (!blocks.length) return -Infinity;
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const gate = mean(blocks) / 10;
  return -0.691 + dB(mean(blocks.filter(p => p > gate)));
}

// 4x interpolator for true peak: 3 in-between points, 24-tap windowed sinc.
const TP = [1, 2, 3].map(p => { const h = new Float64Array(24); let s = 0; for (let k = 0; k < 24; k++) { const x = k - 11 - p / 4, w = Math.cos(Math.PI * x / 25) ** 2; s += h[k] = w * Math.sin(Math.PI * x) / (Math.PI * x); } return h.map(v => v / s); });
function truePeakAt(b, i, max) { // peak around the gap b[i]..b[i+1]; needs b[i-11 .. i+12]
  for (const h of TP) { let s = 0; for (let k = 0, j = i - 11; k < 24; k++, j++) s += b[j] * h[k]; if (s < 0) s = -s; if (s > max) max = s; }
  return max;
}

export class LoudnessMeter {
  constructor(rate, channels) {
    this.block = Math.round(rate / 10); this.f = Array.from({ length: channels }, () => kWeighting(rate).map(c => new Biquad(c)));
    this.energies = []; this.sum = 0; this.n = 0; this.tail = Array.from({ length: channels }, () => new Float32Array(24)); this.peak = 0;
  }
  push(ch) {
    const len = ch[0].length;
    const k = ch.map((x, c) => { const y = Float32Array.from(x); for (const f of this.f[c]) f.run(y); return y; });
    for (let i = 0; i < len;) {
      const n = Math.min(len - i, this.block - this.n);
      for (const y of k) { let s = 0; for (let j = i; j < i + n; j++) s += y[j] * y[j]; this.sum += s; }
      this.n += n; i += n;
      if (this.n === this.block) { this.energies.push(this.sum / this.block); this.sum = this.n = 0; }
    }
    ch.forEach((x, c) => {
      const b = new Float32Array(24 + len); b.set(this.tail[c]); b.set(x, 24);
      let m = this.peak;
      for (let i = 11; i + 12 < b.length; i++) {
        const a = Math.max(Math.abs(b[i]), Math.abs(b[i + 1]));
        if (a > m) m = a;
        if (a > m * 0.5) m = truePeakAt(b, i, m);
      }
      this.peak = m; this.tail[c] = b.slice(-24);
    });
  }
  integrated() { return gatedLoudness(this.energies); }
  truePeakDb() { return 2 * dB(this.peak); }
}

// ---------- tone ----------
export const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
// Octave-band levels (dB) that finished band recordings average out at: the mean of
// 19 mastered rad.typo releases (2026-12-25). Only the shape matters.
export const NEUTRAL = [-15.6, -9.4, -5.9, -6.7, -8.3, -10.2, -12.4, -15.0, -20.2, -28.4];
const N = 4096;
function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let s = 2; s <= N; s <<= 1) {
    const h = s >> 1, st = N / s;
    for (let k = 0; k < h; k++) {
      const c = COS[k * st], d = -SIN[k * st];
      for (let i = k; i < N; i += s) { const j = i + h, x = re[j] * c - im[j] * d, y = re[j] * d + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; }
    }
  }
}
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = Float64Array.from({ length: N / 2 }, (_, i) => Math.sin(2 * Math.PI * i / N));
export class ToneMeter {
  constructor(rate) { this.rate = rate; this.frames = []; }
  // One excerpt of music, mono or stereo.
  push(ch) {
    const len = ch[0].length, two = ch[1] || ch[0];
    for (let o = 0; o + N <= len; o += N) {
      const re = new Float64Array(N), im = new Float64Array(N), bands = new Float64Array(BANDS.length);
      for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); re[i] = ch[0][o + i] * w; im[i] = two[o + i] * w; }
      fft(re, im);
      for (let k = 1; k < N / 2; k++) {
        const f = k * this.rate / N, b = Math.round(Math.log2(f / 1000)) + 5;
        if (b >= 0 && b < bands.length) bands[b] += re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2;
      }
      this.frames.push(bands);
    }
  }
  levels() { // average over the louder frames, each counted equally so one loud song doesn't decide
    const tot = this.frames.map(b => b.reduce((s, x) => s + x, 0)), max = [...tot].sort((a, b) => b - a)[Math.floor(tot.length * 0.05)] || 0;
    const out = new Float64Array(BANDS.length); let n = 0;
    this.frames.forEach((b, i) => { if (tot[i] > max / 100) { n++; for (let k = 0; k < out.length; k++) out[k] += b[k] / tot[i]; } });
    return n ? [...out].map(x => dB(x / n)) : null;
  }
}

// Half-way towards the neutral curve, never more than a few dB in any band.
export function designEq(levels, rate, { strength = 0.5, maxCut = 4, maxBoost = 3, highpassHz = 35 } = {}) {
  const hp = highpassHz ? [highpass(rate, highpassHz)] : [];
  if (!levels || !strength) return { filters: hp, bands: BANDS.slice(1, 9).map(hz => ({ hz, gainDb: 0 })) };
  const mid = [3, 4, 5, 6, 7], off = mid.reduce((s, b) => s + NEUTRAL[b] - levels[b], 0) / mid.length;
  const want = BANDS.map((f, b) => {
    const d = NEUTRAL[b] - levels[b] - off;
    let g = clamp(d * strength, -maxCut, maxBoost);
    if (f <= 63) g = Math.min(g, 1.5);     // don't invent bass a phone never heard
    if (f >= 8000 && d > 12) g = 0;        // nothing up there but codec cut-off or hiss
    return g;
  }).slice(1, 9);
  const freqs = BANDS.slice(1, 9), g = want.slice();
  const make = () => freqs.map((f, i) => i === 0 ? shelf(rate, 90, g[0], false) : i === 7 ? shelf(rate, 5600, g[7], true) : peaking(rate, f, g[i], 1.2));
  for (let it = 0; it < 12; it++) { // neighbouring bands overlap: solve for what was asked
    const f = make();
    freqs.forEach((hz, i) => { g[i] = clamp(g[i] + 0.6 * (want[i] - f.reduce((s, c) => s + response(c, hz, rate), 0)), -maxCut - 1, maxBoost + 1); });
  }
  const filters = make();
  return { filters: [...hp, ...filters], bands: freqs.map((hz, i) => ({ hz, gainDb: +filters.reduce((s, c) => s + response(c, hz, rate), 0).toFixed(1) })) };
}

// ---------- clipping in the source ----------
// Looks for flat tops: several samples in a row stuck near the loudest level of the
// passage, at or near full scale. Overload inside the microphone, before the phone's
// converter, leaves no flat top in the file and can't be seen this way.
export class ClipDetector {
  constructor(rate) { this.rate = rate; this.events = []; this.pos = 0; this.last = -1; this.samples = 0; this.over = 0; this.run = []; }
  push(ch) {
    ch.forEach((x, c) => {
      const r = this.run[c] || (this.run[c] = { n: 0, ref: 0 });
      for (let i = 0; i < x.length; i++) {
        const v = x[i], a = v < 0 ? -v : v;
        if (a >= 0.97) {
          if (a > 1.0005) this.over++;
          if (r.n && Math.sign(v) === Math.sign(r.ref) && Math.abs(v - r.ref) < 0.012) { r.n++; if (r.n === 4) this.hit(this.pos + i - 3); if (r.n >= 4) this.samples += r.n === 4 ? 4 : 1; }
          else { r.n = 1; r.ref = v; }
        } else r.n = 0;
      }
    });
    this.pos += ch[0].length;
  }
  hit(at) { const t = at / this.rate; if (!this.events.length || t - this.events[this.events.length - 1] > 0.05 || t < this.events[this.events.length - 1]) this.events.push(t); }
  report() {
    const minutes = this.pos / this.rate / 60 || 1, times = [...new Set(this.events.map(t => +t.toFixed(1)))].sort((a, b) => a - b), perMinute = times.length / minutes;
    return { verdict: !times.length ? 'none' : perMinute < 3 ? 'occasional' : perMinute < 40 ? 'some' : 'heavy', events: times.length, perMinute: +perMinute.toFixed(1), clippedSamples: this.samples, times: times.slice(0, 200) };
  }
}

// ---------- pass 1: measure ----------
export class SongMeasure {
  constructor(rate, channels, filters) {
    this.rate = rate; this.channels = channels;
    this.eq = Array.from({ length: channels }, () => filters.map(c => new Biquad(c)));
    this.k = Array.from({ length: channels }, () => kWeighting(rate).map(c => new Biquad(c)));
    this.peaks = []; this.energy = []; this.rest = Array.from({ length: channels }, () => new Float32Array(0));
    this.loudest = 0; this.first = true;
    this.kRest = Array.from({ length: channels }, () => new Float32Array(0));
  }
  push(ch, last = false) {
    // 24 samples of context either side of each block for the true-peak interpolator
    const y = ch.map((x, c) => { const v = Float32Array.from(x); for (const f of this.eq[c]) f.run(v); return v; });
    const w = y.map((x, c) => { const v = Float32Array.from(x); for (const f of this.k[c]) f.run(v); return v; });
    const join = (a, b) => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
    const pre = this.first ? 24 : 0; this.first = false;
    const b = y.map((x, c) => { const j = join(this.rest[c], x); return last ? join(pre ? join(new Float32Array(pre), j) : j, new Float32Array(24 + HOP)) : pre ? join(new Float32Array(pre), j) : j; });
    const kb = w.map((x, c) => { const j = join(this.kRest[c], x); return last ? join(j, new Float32Array(HOP)) : j; });
    const hops = Math.floor(Math.min((b[0].length - 48) / HOP, kb[0].length / HOP));
    const P = new Float32Array(hops), E = new Float32Array(hops);
    for (let c = 0; c < b.length; c++) {
      const x = b[c], kx = kb[c];
      for (let h = 0; h < hops; h++) {
        const s = 24 + h * HOP; let m = 0, e = 0;
        for (let i = s - 1; i <= s + HOP; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > m) m = a; }
        if (m > this.loudest) this.loudest = m;
        if (m > this.loudest * 0.2) { const t = m * 0.6; for (let i = s - 1; i < s + HOP; i++) if (x[i] > t || x[i] < -t || x[i + 1] > t || x[i + 1] < -t) m = truePeakAt(x, i, m); }
        for (let i = h * HOP; i < (h + 1) * HOP; i++) e += kx[i] * kx[i];
        if (m > P[h]) P[h] = m;
        E[h] += e / HOP;
      }
      this.rest[c] = x.slice(hops * HOP); this.kRest[c] = kx.slice(hops * HOP);
    }
    if (hops > 0) { this.peaks.push(P); this.energy.push(E); }
  }
  finish() {
    this.push(this.rest.map(() => new Float32Array(0)), true);
    const flat = l => { const o = new Float32Array(l.reduce((n, a) => n + a.length, 0)); let w = 0; for (const a of l) { o.set(a, w); w += a.length; } return o; };
    return { rate: this.rate, peaks: flat(this.peaks), energy: flat(this.energy) };
  }
}

// ---------- the gain curve ----------
/**
 * One gain value per 64 samples, played back as straight lines between them.
 * song: hop range [from, to) that is the song itself; anything outside (applause) is held lower.
 */
export function planGain(m, { target = -14, ceilingDb = -1.3, ride = 0.35, maxRide = 2.5, applauseBelow = 8, maxLimitDb = 8, songFrom = 0, songTo = m.peaks.length, correctionDb = 0 } = {}) {
  const { peaks, energy, rate } = m, n = peaks.length, hz = rate / HOP;
  songTo = Math.min(songTo, n);
  // Slow riding: 3 s loudness against the song's own average, eased over several seconds.
  const step = Math.max(1, Math.round(hz / 10)), nb = Math.ceil(n / step), be = new Float64Array(nb);
  for (let i = 0; i < n; i++) be[i / step | 0] += energy[i] / step;
  const sf = Math.floor(songFrom / step), st = Math.max(sf + 1, Math.ceil(songTo / step));
  const own = gatedLoudness(be.subarray(sf, st));
  if (!isFinite(own)) return { gain: new Float32Array(n + 1), silent: true, makeupDb: 0, limiting: { maxDb: 0, p95Db: 0, share: 0 }, rideDb: [0, 0], predicted: -Infinity };
  const raw = new Float64Array(nb);
  for (let i = sf; i < st; i++) {
    const a = Math.max(sf, i - 15), b = Math.min(st, i + 15); let s = 0;
    for (let j = a; j < b; j++) s += be[j];
    const d = -0.691 + dB(s / (b - a)) - own;
    raw[i] = d < -14 ? 0 : clamp(-ride * d, -maxRide, maxRide); // leave silences and talk alone
  }
  for (let i = 0; i < sf; i++) raw[i] = raw[sf];
  for (let i = st; i < nb; i++) raw[i] = raw[st - 1];
  const sigma = 25, rideDb = new Float64Array(nb); // 2.5 s, zero phase
  for (let i = 0; i < nb; i++) { let s = 0, w = 0; for (let j = Math.max(0, i - 75); j <= Math.min(nb - 1, i + 75); j += 3) { const g = Math.exp(-0.5 * ((j - i) / sigma) ** 2); s += g * raw[j]; w += g; } rideDb[i] = s / w; }

  // Outside the song: applause sits below the music, eased over 1.5 s.
  const outside = (a, b) => b - a < 5 ? -Infinity : gatedLoudness(be.subarray(a, b));
  const cut = l => isFinite(l) ? Math.min(0, own - applauseBelow - l) : -applauseBelow / 2;
  const preCut = cut(outside(0, sf)), postCut = cut(outside(st, nb)), ease = 1.5 * hz;
  const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  const slow = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = clamp(i / step - 0.5, 0, nb - 1), k = Math.min(nb - 1, x | 0), f = x - k;
    let d = rideDb[k] * (1 - f) + rideDb[Math.min(nb - 1, k + 1)] * f;
    if (i > songTo) d += postCut * smooth((i - songTo) / ease);
    if (i < songFrom) d += preCut * smooth((songFrom - i) / ease);
    slow[i] = lin(d);
  }

  // Limiter: look-ahead minimum, ~120 ms release, then smoothed so the gain never jumps.
  const ceil = lin(ceilingDb), look = 6, rel = 1 - Math.exp(-1 / (0.12 * hz));
  const need = new Float32Array(n + 1), held = new Float32Array(n + 1), red = new Float32Array(n + 1);
  const limit = G => {
    for (let k = 0; k <= n; k++) { // value at the edge between hops k-1 and k must suit both
      const p = Math.max(k ? peaks[k - 1] * slow[k - 1] : 0, k < n ? peaks[k] * slow[k] : 0) * G * 1.002;
      need[k] = p > ceil ? ceil / p : 1;
    }
    for (let k = 0; k <= n; k++) { let v = 1; for (let j = Math.max(0, k - look); j <= Math.min(n, k + look); j++) if (need[j] < v) v = need[j]; held[k] = v; }
    for (let k = 1; k <= n; k++) { const up = held[k - 1] + rel * (1 - held[k - 1]); if (up < held[k]) held[k] = up; }
    for (let k = 0; k <= n; k++) { let s = 0; for (let j = k - look; j <= k + look; j++) s += held[clamp(j, 0, n)]; red[k] = s / (2 * look + 1); }
  };
  const loud = G => {
    limit(G);
    const e = new Float64Array(st - sf);
    for (let i = sf * step; i < Math.min(n, st * step); i++) { const g = slow[i] * G * (red[i] + red[i + 1]) / 2; e[(i / step | 0) - sf] += energy[i] * g * g / step; }
    return gatedLoudness(e);
  };
  const stats = () => { const r = []; let max = 0, c = 0; for (let i = songFrom; i < songTo; i++) { const d = -2 * dB(red[i]); r.push(d); if (d > max) max = d; if (d > 0.5) c++; } r.sort((a, b) => a - b); return { maxDb: +max.toFixed(1), p95Db: +(r[Math.floor(r.length * 0.95)] || 0).toFixed(1), share: +(c / (r.length || 1)).toFixed(3) }; };
  const goal = target + correctionDb;
  let lo = goal - own - 3, hi = goal - own + 14, mk = goal - own;
  for (let i = 0; i < 12; i++) { const l = loud(lin(mk)); if (Math.abs(l - goal) < 0.02) break; if (l < goal) lo = mk; else hi = mk; mk = i < 3 ? clamp(mk + goal - l, lo, hi) : (lo + hi) / 2; }
  let predicted = loud(lin(mk)), limiting = stats(), capped = false;
  while (limiting.p95Db > maxLimitDb && mk > -60) { capped = true; mk -= Math.max(0.25, (limiting.p95Db - maxLimitDb) / 2); predicted = loud(lin(mk)); limiting = stats(); }
  const gain = new Float32Array(n + 1), G = lin(mk);
  for (let k = 0; k <= n; k++) gain[k] = red[k] * G * (k === 0 ? slow[0] : k === n ? slow[n - 1] : Math.min(slow[k - 1], slow[k]));
  let r0 = 0, r1 = 0; for (let i = sf; i < st; i++) { r0 = Math.min(r0, rideDb[i]); r1 = Math.max(r1, rideDb[i]); }
  return { gain, makeupDb: mk, sourceLufs: own, predicted, limiting, capped, rideDb: [+r0.toFixed(1), +r1.toFixed(1)] };
}

// ---------- pass 2: render ----------
export class SongRender {
  // total: samples in the song; fades in samples
  constructor(channels, filters, gain, total, fadeIn, fadeOut) {
    this.eq = Array.from({ length: channels }, () => filters.map(c => new Biquad(c)));
    Object.assign(this, { gain, total, fadeIn: Math.max(1, fadeIn), fadeOut: Math.max(1, fadeOut), pos: 0 });
  }
  push(ch) {
    const { gain, total, fadeIn, fadeOut, pos } = this, len = ch[0].length;
    const out = ch.map((x, c) => { const v = Float32Array.from(x); for (const f of this.eq[c]) f.run(v); return v; });
    for (let i = 0; i < len; i++) {
      const at = pos + i, k = at >> 6, f = (at & 63) / 64;
      let g = k + 1 < gain.length ? gain[k] * (1 - f) + gain[k + 1] * f : gain[gain.length - 1];
      if (at < fadeIn) g *= 0.5 - 0.5 * Math.cos(Math.PI * at / fadeIn);
      const left = total - at;
      if (left < fadeOut) g *= left <= 0 ? 0 : 0.5 - 0.5 * Math.cos(Math.PI * left / fadeOut);
      for (let c = 0; c < out.length; c++) out[c][i] *= g;
    }
    this.pos += len;
    return out;
  }
}
