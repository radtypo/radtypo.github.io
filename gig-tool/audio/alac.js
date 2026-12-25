// Apple Lossless decoder (Voice Memos set to "Lossless"). Chrome and Firefox can't
// decode ALAC, so this makes those files work everywhere, one packet at a time.
// Written from the published format (Apple's Apache-2.0 reference describes it).
export class AlacDecoder {
  constructor(cookie) {
    const v = new DataView(cookie.buffer, cookie.byteOffset, cookie.byteLength);
    this.frame = v.getUint32(0); this.bits = cookie[5];
    this.mult = cookie[6]; this.history = cookie[7]; this.limit = cookie[8];
    this.channels = cookie[9]; this.rate = v.getUint32(20);
    this.err = new Int32Array(this.frame);
    this.pcm = [new Int32Array(this.frame), new Int32Array(this.frame)];
    this.low = [new Int32Array(this.frame), new Int32Array(this.frame)];
  }
  get(n) { // n <= 32
    let x = 0;
    while (n > 0) {
      const free = 8 - (this.p & 7), k = Math.min(free, n);
      x = x * (1 << k) + ((this.b[this.p >> 3] >> (free - k)) & ((1 << k) - 1));
      this.p += k; n -= k;
    }
    return x;
  }
  sget(n) { const x = this.get(n); return n < 32 ? (x << (32 - n)) >> (32 - n) : x | 0; }
  scalar(k, bps) {
    let x = 0;
    while (x < 9 && this.get(1)) x++;
    if (x > 8) return this.get(bps);
    if (k !== 1) {
      const p = this.p, e = this.get(k);
      x = x * ((1 << k) - 1);
      if (e > 1) x += e - 1; else this.p = p + k - 1;
    }
    return x;
  }
  rice(out, n, bps, mult) {
    let h = this.history, sign = 0;
    for (let i = 0; i < n; i++) {
      let k = Math.min(31 - Math.clz32((h >> 9) + 3), this.limit);
      const x = this.scalar(k, bps) + sign;
      sign = 0;
      out[i] = x % 2 ? -(x + 1) / 2 : x / 2;
      h = x > 0xffff ? 0xffff : h + x * mult - ((h * mult) >> 9);
      if (h < 128 && i + 1 < n) {
        k = Math.min(7 - (h ? 31 - Math.clz32(h) : 0) + ((h + 16) >> 6), this.limit);
        const zeros = Math.min(this.scalar(k, 16), n - i - 1);
        out.fill(0, i + 1, i + 1 + zeros); i += zeros;
        if (zeros <= 0xffff) sign = 1;
        h = 0;
      }
    }
  }
  predict(e, out, n, bps, c, order, quant) {
    const s = 32 - bps;
    out[0] = e[0];
    if (!order) { for (let i = 1; i < n; i++) out[i] = e[i]; return; }
    const warm = order === 31 ? n - 1 : Math.min(order, n - 1);
    for (let i = 1; i <= warm; i++) out[i] = ((out[i - 1] + e[i]) << s) >> s;
    const round = quant ? 1 << (quant - 1) : 0;
    for (let i = warm + 1; i < n; i++) {
      const at = i - order, d = out[at - 1];
      let sum = 0, err = e[i];
      for (let j = 0; j < order; j++) sum = (sum + Math.imul(out[at + j] - d, c[j])) | 0;
      out[i] = ((((sum + round) >> quant) + d + err) << s) >> s;
      const es = Math.sign(err);
      if (es) for (let j = 0; j < order && err * es > 0; j++) {
        const v = d - out[at + j], g = Math.sign(v) * es;
        c[j] -= g;
        err -= ((v * g) >> quant) * (j + 1);
      }
    }
  }
  // One packet -> [Float32Array per channel]
  decode(bytes) {
    this.b = bytes; this.p = 0;
    const out = [];
    let n = this.frame;
    while (out.length < this.channels && this.p + 3 <= bytes.length * 8) {
      const el = this.get(3);
      if (el === 7) break;
      if (el !== 0 && el !== 1 && el !== 3) throw new Error('Unreadable Apple Lossless packet');
      n = this.element(el === 1 ? 2 : 1, out);
    }
    while (out.length < this.channels) out.push(new Float32Array(n));
    return out;
  }
  element(ch, out) {
    this.get(16);
    const sized = this.get(1), extra = this.get(2) * 8, raw = this.get(1);
    const n = sized ? this.get(32) : this.frame, bps = this.bits - extra + ch - 1;
    if (n > this.frame) throw new Error('Unreadable Apple Lossless packet');
    const [A, B] = this.pcm;
    let low = extra;
    if (raw) {
      for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) this.pcm[c][i] = this.sget(this.bits);
      low = 0;
    } else {
      const shift = this.get(8), weight = this.get(8), set = [];
      for (let c = 0; c < ch; c++) {
        const type = this.get(4), quant = this.get(4), mult = this.get(3), order = this.get(5), coef = new Int32Array(order);
        for (let i = order - 1; i >= 0; i--) coef[i] = this.sget(16);
        set.push({ type, quant, mult, order, coef });
      }
      if (extra) for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) this.low[c][i] = this.get(extra);
      for (let c = 0; c < ch; c++) {
        const s = set[c];
        this.rice(this.err, n, bps, (s.mult * this.mult) >> 2);
        if (s.type === 15) this.predict(this.err, this.err, n, bps, null, 31, 0);
        this.predict(this.err, this.pcm[c], n, bps, s.coef, s.order, s.quant);
      }
      if (ch === 2 && weight) for (let i = 0; i < n; i++) {
        const a = A[i] - (Math.imul(B[i], weight) >> shift);
        A[i] = B[i] + a; B[i] = a;
      }
    }
    const scale = 1 / 2 ** (this.bits - 1);
    for (let c = 0; c < ch; c++) {
      const f = new Float32Array(n), s = this.pcm[c], l = this.low[c];
      if (low) for (let i = 0; i < n; i++) f[i] = (s[i] * (1 << low) + l[i]) * scale;
      else for (let i = 0; i < n; i++) f[i] = s[i] * scale;
      out.push(f);
    }
    return n;
  }
}
