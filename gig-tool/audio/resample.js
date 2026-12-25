// Streaming sample-rate conversion: Kaiser-windowed sinc, polyphase, zero phase
// (output sample n sits exactly at input time n * inRate / outRate).
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const bessel = x => { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; };

export class Resampler {
  // Fractions of the lower Nyquist: flat up to pass, ~80 dB down from stop. A stop above 1
  // lets a little fold back, but only into the band above (2 - stop).
  constructor(inRate, outRate, pass = 0.88, stop = 1) {
    const g = gcd(inRate, outRate);
    this.L = outRate / g; this.M = inRate / g;
    this.same = this.L === this.M;
    if (this.same) return;
    const nyq = Math.min(inRate, outRate) / 2, width = nyq * (stop - pass) / inRate; // cycles per input sample
    const half = 2 * Math.ceil(72 / (2.285 * 2 * Math.PI * width) / 4), taps = this.taps = half * 2;
    const fc = (nyq * (stop + pass) / 2) / inRate, beta = 7.857, i0 = bessel(beta);
    this.half = half;
    this.bank = new Float32Array(this.L * taps);
    for (let p = 0; p < this.L; p++) {
      let sum = 0;
      for (let k = 0; k < taps; k++) {
        const x = k - half + 1 - p / this.L, r = x / half;
        const w = Math.abs(r) >= 1 ? 0 : bessel(beta * Math.sqrt(1 - r * r)) / i0;
        sum += this.bank[p * taps + k] = w * 2 * fc * (x === 0 ? 1 : Math.sin(2 * Math.PI * fc * x) / (2 * Math.PI * fc * x));
      }
      for (let k = 0; k < taps; k++) this.bank[p * taps + k] /= sum;
    }
    this.buf = new Float32Array(half - 1); // silence before the start
    this.base = 0;  // whole input samples consumed, plus phase
    this.phase = 0; this.pos = 0; this.nIn = 0; this.nOut = 0;
  }
  push(x) {
    if (this.same) return x;
    this.nIn += x.length;
    const { taps, L, M, bank } = this;
    const b = new Float32Array(this.buf.length + x.length);
    b.set(this.buf); b.set(x, this.buf.length);
    const out = new Float32Array(Math.max(0, Math.ceil((b.length - taps - this.pos + 1) * L / M) + 1));
    let n = 0, pos = this.pos, ph = this.phase;
    while (pos + taps <= b.length) {
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, i = pos;
      for (let h = ph * taps, end = h + taps; h < end; h += 4, i += 4) { // taps is a multiple of 4
        s0 += b[i] * bank[h]; s1 += b[i + 1] * bank[h + 1]; s2 += b[i + 2] * bank[h + 2]; s3 += b[i + 3] * bank[h + 3];
      }
      out[n++] = s0 + s1 + s2 + s3;
      ph += M;
      if (ph >= L) { pos += Math.floor(ph / L); ph %= L; }
    }
    const keep = Math.min(pos, b.length);
    this.buf = b.slice(keep); this.pos = pos - keep; this.phase = ph; this.nOut += n;
    return out.subarray(0, n);
  }
  flush() {
    if (this.same) return new Float32Array(0);
    const want = Math.round(this.nIn * this.L / this.M) - this.nOut, nIn = this.nIn;
    const out = this.push(new Float32Array(this.taps + this.M));
    this.nIn = nIn;
    return out.subarray(0, Math.max(0, want));
  }
}
