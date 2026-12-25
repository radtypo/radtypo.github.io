/* groove picture engine: cover art in, an audio side out.
   No dependencies; runs in a browser (window.Groove) and in Node (require).

   Geometry. Seen from above, a record turns clockwise under a still stylus, so the
   groove is written anticlockwise on the disc, from the rim inwards. Angle a (turns)
   is measured anticlockwise from 12 o'clock on the disc; the first sample is a = 0.
   A pixel right of centre (3 o'clock) is therefore reached three quarters of the way
   round. tests/engine.test.js pins this: get it wrong and every picture is mirrored. */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Groove = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TAU = Math.PI * 2;

  const DEFAULTS = {
    rpm: 100 / 3,       // platter speed
    lpi: 176.5,         // grooves per inch: the real figure must come from the cutter
    rOut: 146,          // mm, first modulated groove
    rIn: 59.64,         // mm, last one (with 176.5 lpi: 600 turns, 18 minutes, what Loose Hair recommends as a maximum)
    rate: 44100,        // samples per second
    steps: 900,         // picture steps per turn
    lo: 1000, hi: 3000, // hiss band, Hz. What shows is groove speed, not pitch, and low hiss heats the head far less
    envelope: 'constant', // 'constant': a tone that wanders at random across the band, always at full height; 'noise': band-passed noise
    riaa: true,         // the cutting chain adds RIAA treble boost, so take it out of the file and keep groove speed even
    velocity: 10,       // cm/s peak the cutter sets the loudest hiss to; used here only for the needle-tip limit
    tipUm: 18,          // playback tip radius, micrometres
    peakDb: -6,         // peak of the loudest hiss, dBFS (the cut level is set by the cutter)
    floorDb: -30,       // quietest hiss, relative to the loudest
    toneCurve: null,    // [[tone wanted, tone to ask for], ...] measured from the test disc by read_test.py
    ppm: 0,             // measured speed error of lathe against audio clock; the file is corrected for it
    seed: 1
  };

  function plan(o) {
    const s = Object.assign({}, DEFAULTS, o);
    s.pitch = 25.4 / s.lpi;
    s.turns = Math.floor((s.rOut - s.rIn) / s.pitch + 1e-9);
    // ppm > 0 means the platter runs fast against the audio clock: turns are shorter
    s.period = 60 / s.rpm / (1 + s.ppm * 1e-6);
    s.seconds = s.turns * s.period;
    if (s.turnPeriods) { // measured seconds per turn (speed.py curve), used instead of ppm
      if (s.turnPeriods.length < s.turns) throw new Error('turnPeriods is shorter than the side');
      s.starts = [0];
      for (let n = 0; n < s.turns; n++) s.starts.push(s.starts[n] + s.turnPeriods[n] * s.rate);
      s.seconds = s.starts[s.turns] / s.rate; s.period = s.seconds / s.turns;
    }
    s.samples = Math.round(s.seconds * s.rate);
    return s;
  }

  // seeded noise, so the same cover and settings always give the same file
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /* cover -> tone map. rgba: {width,height,data}. Result: square grid of 0..1, 1 = loudest hiss.
     invert (the default) makes the cover's DARK areas loud: with a torch beside the lens, smooth groove
     shines straight back and hiss scatters the light away (optics.py, and a real disc by Vinyl Draw).
     style 'fine' keeps the brushwork, 'bold' reduces it to a few flat levels. */
  function tone(img, o) {
    o = Object.assign({ size: 512, style: 'fine', contrast: 1, invert: true, blur: null }, o);
    const n = o.size, W = img.width, H = img.height, side = Math.min(W, H);
    const ox = (W - side) / 2, oy = (H - side) / 2, g = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const x0 = Math.floor(ox + x * side / n), x1 = Math.max(x0 + 1, Math.floor(ox + (x + 1) * side / n));
      const y0 = Math.floor(oy + y * side / n), y1 = Math.max(y0 + 1, Math.floor(oy + (y + 1) * side / n));
      let v = 0, c = 0;
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
        const k = 4 * (Math.min(H - 1, j) * W + Math.min(W - 1, i));
        v += 0.2126 * img.data[k] + 0.7152 * img.data[k + 1] + 0.0722 * img.data[k + 2]; c++;
      }
      g[y * n + x] = v / c / 255;
    }
    let out = blur(g, n, o.blur != null ? o.blur : (o.style === 'bold' ? n / 90 : 0.6));
    // spread the tones inside the disc evenly, half way to full equalisation
    const inside = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (Math.hypot(x - n / 2 + .5, y - n / 2 + .5) < n / 2) inside.push(out[y * n + x]);
    const sorted = Float32Array.from(inside).sort(), m = sorted.length;
    const lo = sorted[Math.floor(m * .02)], hi = Math.max(lo + 1e-3, sorted[Math.floor(m * .98)]);
    const rank = v => { let a = 0, b = m; while (a < b) { const c = (a + b) >> 1; if (sorted[c] < v) a = c + 1; else b = c; } return a / m; };
    const res = new Float32Array(n * n);
    for (let i = 0; i < res.length; i++) {
      let v = 0.5 * Math.min(1, Math.max(0, (out[i] - lo) / (hi - lo))) + 0.5 * rank(out[i]);
      v = Math.min(1, Math.max(0, 0.5 + (v - 0.5) * o.contrast));
      if (o.style === 'bold') v = v < 0.42 ? 0 : v < 0.68 ? 0.5 : 1;
      res[i] = o.invert ? 1 - v : v;
    }
    return { size: n, data: res };
  }

  function blur(g, n, s) {
    if (s <= 0) return g;
    const r = Math.ceil(s * 3), k = []; let sum = 0;
    for (let i = -r; i <= r; i++) { const w = Math.exp(-i * i / 2 / s / s); k.push(w); sum += w; }
    const pass = (a, dx, dy) => {
      const b = new Float32Array(n * n);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        let v = 0;
        for (let i = -r; i <= r; i++) v += k[i + r] * a[Math.min(n - 1, Math.max(0, y + i * dy)) * n + Math.min(n - 1, Math.max(0, x + i * dx))];
        b[y * n + x] = v / sum;
      }
      return b;
    };
    return pass(pass(g, 1, 0), 0, 1);
  }

  // tone at a point of the disc: r in mm, a in turns anticlockwise from 12 o'clock
  function at(map, s, r, a) {
    const n = map.size, t = a * TAU, k = r / s.rOut / 2;
    const x = (0.5 - Math.sin(t) * k) * n - .5, y = (0.5 - Math.cos(t) * k) * n - .5;
    const i = Math.min(n - 2, Math.max(0, Math.floor(x))), j = Math.min(n - 2, Math.max(0, Math.floor(y)));
    const u = Math.min(1, Math.max(0, x - i)), v = Math.min(1, Math.max(0, y - j)), d = map.data, p = j * n + i;
    return (d[p] * (1 - u) + d[p + 1] * u) * (1 - v) + (d[p + n] * (1 - u) + d[p + n + 1] * u) * v;
  }

  // tone -> hiss gain, 0 dB at the loudest, floorDb at the quietest
  const gain = (s, v) => { const f = Math.pow(10, s.floorDb / 20); return f + (1 - f) * (s.toneCurve ? curve(s.toneCurve, v) : v); };
  const curve = (c, v) => { let i = 1; while (i < c.length - 1 && c[i][0] < v) i++; const [a, b] = c[i - 1], [d, e] = c[i]; return b + (e - b) * Math.min(1, Math.max(0, (v - a) / (d - a))); };

  // RIAA playback curve, relative to 1 kHz
  const riaa = f => { const h = f => { const w = TAU * f; return Math.sqrt(1 + (w * 318e-6) ** 2) / Math.sqrt((1 + (w * 3180e-6) ** 2) * (1 + (w * 75e-6) ** 2)); }; return h(f) / h(1000); };

  // loudest level a playback tip can follow at radius r, relative to the loudest hiss
  const tipLimit = (s, r) => Math.min(1, 100 * (s.rpm / 60 * TAU * r / 1000) ** 2 / (TAU * s.hi * s.tipUm * 1e-6) / s.velocity);

  function hiss(s, length) { return s.envelope === 'constant' ? wander(s, length) : noiseBand(s, length); }

  /* constant-envelope hiss: a tone whose pitch wanders at random, evenly across the band. Every
     wave reaches full height, so it scatters more light than noise with the same peak. */
  function wander(s, length) {
    const N = length || 1048573, rand = rng(s.seed), y = new Float32Array(N), f = new Float64Array(N);
    const hop = Math.round(s.rate / 800); // a new target pitch 800 times a second, joined smoothly
    const K = Math.floor(N / hop), t = Array.from({ length: K }, rand), margin = 0.06 * (s.hi - s.lo);
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const p = i / N * K, k = Math.floor(p), u = (1 - Math.cos(Math.PI * (p - k))) / 2;
      sum += f[i] = s.lo + margin + (s.hi - s.lo - 2 * margin) * (t[k] * (1 - u) + t[(k + 1) % K] * u);
    }
    const fix = (Math.round(sum / s.rate) - sum / s.rate) * s.rate / N; // whole number of waves, so the loop has no click
    const top = s.riaa ? riaa(s.lo) : 1;
    let ph = 0;
    for (let i = 0; i < N; i++) { ph += (f[i] + fix) / s.rate; y[i] = Math.sin(TAU * (ph % 1)) * (s.riaa ? riaa(f[i]) / top : 1); }
    return y;
  }

  /* band-passed hiss (compared with the wandering tone on the test disc only; it isn't corrected for RIAA here): windowed-sinc filter over seeded noise, looped. The loop length is
     prime, so it never lines up with a turn and leaves no pattern. Peak is 1. */
  function noiseBand(s, length) {
    const N = length || 1048573, taps = 255, h = new Float64Array(taps), mid = (taps - 1) / 2;
    for (let i = 0; i < taps; i++) {
      const x = i - mid, sinc = f => x === 0 ? 2 * f : Math.sin(TAU * f * x) / (Math.PI * x);
      h[i] = (sinc(s.hi / s.rate) - sinc(s.lo / s.rate)) * (0.42 - 0.5 * Math.cos(TAU * i / (taps - 1)) + 0.08 * Math.cos(2 * TAU * i / (taps - 1)));
    }
    const rand = rng(s.seed), w = new Float32Array(N), y = new Float32Array(N);
    for (let i = 0; i < N; i++) w[i] = rand() * 2 - 1;
    let sq = 0;
    for (let i = 0; i < N; i++) { let v = 0; for (let k = 0; k < taps; k++) { let j = i - k; if (j < 0) j += N; v += h[k] * w[j]; } y[i] = v; sq += v * v; }
    const c = 2.5 * Math.sqrt(sq / N); // soft limit at 2.5 sigma
    for (let i = 0; i < N; i++) y[i] = Math.tanh(y[i] / c * 1.2) / Math.tanh(1.2 * 1.6);
    let pk = 0; for (let i = 0; i < N; i++) pk = Math.max(pk, Math.abs(y[i]));
    for (let i = 0; i < N; i++) y[i] /= pk;
    return y;
  }

  // samples [from, from+count) of the side, as floats
  function render(map, s, noise, from, count) {
    const out = new Float32Array(count), pk = Math.pow(10, s.peakDb / 20), per = s.period * s.rate, stepLen = per / s.steps;
    let lastStep = -1, g0 = 0, g1 = 0, n = 0;
    const level = k => { const a = k / s.steps; if (a < 0 || a >= s.turns) return 0; const r = s.rOut - a * s.pitch; return gain(s, at(map, s, r, a % 1)) * tipLimit(s, r); };
    for (let i = 0; i < count; i++) {
      let p = (from + i) / stepLen;
      if (s.starts) {
        while (n < s.turns - 1 && from + i >= s.starts[n + 1]) n++;
        p = (n + (from + i - s.starts[n]) / (s.starts[n + 1] - s.starts[n])) * s.steps;
      }
      const k = Math.floor(p);
      if (k !== lastStep) { g0 = level(k); g1 = level(k + 1); lastStep = k; }
      const f = p - k, m = f < .75 ? 0 : (f - .75) * 4; // hold, then a short slide to the next step
      out[i] = pk * (g0 + (g1 - g0) * m) * noise[(from + i) % noise.length];
    }
    return out;
  }

  function wavHeader(samples, rate, channels) {
    const b = new DataView(new ArrayBuffer(44)), bytes = samples * channels * 2;
    const str = (o, t) => { for (let i = 0; i < 4; i++) b.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); b.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
    b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, channels, true);
    b.setUint32(24, rate, true); b.setUint32(28, rate * channels * 2, true); b.setUint16(32, channels * 2, true); b.setUint16(34, 16, true);
    str(36, 'data'); b.setUint32(40, bytes, true);
    return new Uint8Array(b.buffer);
  }
  function pcm16(f) { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) o[i] = Math.round(Math.max(-1, Math.min(1, f[i])) * 32767); return o; }

  // degrees the picture has twisted at radius r when the platter is off by ppm and the file isn't corrected
  const twist = (s, r, ppm) => 360 * (s.rOut - r) / s.pitch * ppm * 1e-6;

  return { DEFAULTS, plan, tone, at, gain, hiss, render, riaa, tipLimit, wavHeader, pcm16, twist, rng };
});
