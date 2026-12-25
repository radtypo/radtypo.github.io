// Small random-access reader over a Blob/File, with one cached window so that
// walking box/frame/page headers doesn't make a Blob read per header.
export class Reader {
  constructor(blob, windowBytes = 1 << 20) {
    this.blob = blob; this.size = blob.size; this.win = windowBytes;
    this.at = 0; this.buf = new Uint8Array(0);
  }
  // Bytes [off, off+len), clipped to the end of the file.
  async bytes(off, len) {
    const end = Math.min(this.size, off + len);
    if (off >= end) return new Uint8Array(0);
    if (off >= this.at && end <= this.at + this.buf.length) return this.buf.subarray(off - this.at, end - this.at);
    if (end - off >= this.win) return this.direct(off, end - off);
    this.buf = await this.direct(off, Math.min(this.win, this.size - off));
    this.at = off;
    return this.buf.subarray(0, end - off);
  }
  async direct(off, len) {
    return new Uint8Array(await this.blob.slice(off, off + len).arrayBuffer());
  }
  // Read many (offset, size) items; neighbours closer than `gap` share one read.
  // `out` receives the items back to back. Used for audio interleaved with video.
  async gather(offsets, sizes, a, b, gap = 65536) {
    let total = 0;
    for (let i = a; i < b; i++) total += sizes[i];
    const out = new Uint8Array(total), starts = new Uint32Array(b - a + 1);
    let w = 0;
    for (let i = a; i < b; i++) { starts[i - a] = w; w += sizes[i]; }
    starts[b - a] = w;
    const runs = [];
    for (let i = a; i < b;) {
      let j = i + 1, end = offsets[i] + sizes[i];
      while (j < b && offsets[j] >= end && offsets[j] - end <= gap && offsets[j] + sizes[j] - offsets[i] < (8 << 20)) {
        end = offsets[j] + sizes[j]; j++;
      }
      runs.push([i, j, offsets[i], end]);
      i = j;
    }
    for (let r = 0; r < runs.length; r += 8) {
      await Promise.all(runs.slice(r, r + 8).map(async ([i, j, s, e]) => {
        const d = await this.direct(s, e - s);
        for (let k = i; k < j; k++) out.set(d.subarray(offsets[k] - s, offsets[k] - s + sizes[k]), starts[k - a]);
      }));
    }
    return { data: out, starts };
  }
}

// Growable numeric list that ends up as a typed array (packet tables run to 500,000+).
export class NumList {
  constructor(Type = Float64Array) { this.a = new Type(4096); this.n = 0; }
  push(v) {
    if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = v;
  }
  done() { return this.a.slice(0, this.n); }
}

export const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
export const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
