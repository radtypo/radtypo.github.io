// openRecording(file): random access to a long recording without ever holding it
// all as PCM. Audio is decoded in ~40 s pieces, on this device, on demand.
//
//   const rec = await openRecording(file);
//   rec.duration, rec.sampleRate, rec.channels, rec.container, rec.recordedAt
//   const [left, right] = await rec.read(60, 90);         // native sample rate
//   const mono = await rec.analysis(11025, p => ...);     // whole gig, mono
//   await rec.stream(11025, (mono, startSample) => ...);  // same, without holding it
import { Reader, view, fourcc } from './reader.js';
import { parseMp4, adts } from './mp4.js';
import { parseWav, parseMp3, mp3Header, parseOgg, parseWebm, oggPage, patchPage } from './containers.js';
import { AlacDecoder } from './alac.js';
import { Resampler } from './resample.js';

const CHUNK = 40;                     // seconds decoded at a time
const WHOLE_LIMIT = 1.2e9;            // bytes of PCM we'll accept when a file can't be decoded in pieces
const err = (code, message, extra) => Object.assign(new Error(message), { code }, extra);

/**
 * @param {Blob} file
 * @param {{onWarning?: (w:{code,message})=>void, onProgress?: (p:number)=>void,
 *          decodeBytes?: (bytes:Uint8Array, rate:number)=>Promise<Float32Array[]>, allowLarge?: boolean}} [opts]
 *   decodeBytes replaces the browser's decoder (tests); allowLarge skips the size stop.
 */
export async function openRecording(file, opts = {}) {
  const rd = new Reader(file), h = (await rd.bytes(0, 16)).slice();
  if (h.length < 12) throw err('EMPTY', 'This file is empty.');
  const tag = fourcc(h, 0), box = fourcc(h, 4);
  let t;
  try {
    if ((tag === 'RIFF' || tag === 'RF64' || tag === 'BW64') && fourcc(h, 8) === 'WAVE') t = await parseWav(rd);
    else if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(box)) t = await parseMp4(rd);
    else if (tag === 'OggS') t = await parseOgg(rd, opts.onProgress);
    else if (h[0] === 0x1a && h[1] === 0x45) t = await parseWebm(rd, opts.onProgress);
    else if (tag.startsWith('ID3') || mp3Header(h, 0)) t = await parseMp3(rd, opts.onProgress);
    else throw err('EXOTIC', 'Unknown file type');
    prepare(t);
    if (t.offsets) { // a half-copied file: keep the part that arrived
      let n = t.offsets.length;
      while (n && t.offsets[n - 1] + t.sizes[n - 1] > file.size) n--;
      if (!n) throw err('EMPTY', 'There is no sound in this file.');
      if (n < t.offsets.length) {
        t.offsets = t.offsets.subarray(0, n); t.sizes = t.sizes.subarray(0, n);
        opts.onWarning?.({ code: 'TRUNCATED', message: 'The end of this file is missing, so the recording stops early.' });
      }
    }
    if (t.truncated) opts.onWarning?.({ code: 'TRUNCATED', message: 'The end of this file is missing, so the recording stops early.' });
    if (!t.pieces) throw err('EXOTIC', `No piecewise decoder for ${t.codec}`);
  } catch (e) {
    if (e.code !== 'EXOTIC') throw e;
    t = await wholeFile(file, opts, t);
  }
  return new Recording(file, rd, t, opts);
}

// Work out packet length, output rate and the edit list in samples.
function prepare(t) {
  if (t.offsets?.done) { t.offsets = t.offsets.done(); t.sizes = t.sizes.done(); }
  if (t.codec === 'aac') {
    const byClock = (t.delta === 1024 || t.delta === 2048) && t.timescale >= 8000;
    t.spp = byClock ? t.delta : t.sbr ? 2048 : 1024;
    t.sampleRate = byClock ? t.timescale : t.outRate;
    t.pre = 3; t.pieces = true;
  } else if (t.codec === 'alac') {
    t.alac = new AlacDecoder(t.config);
    Object.assign(t, { spp: t.alac.frame, sampleRate: t.alac.rate, channels: t.alac.channels, pre: 0, pieces: true });
  } else if (t.codec === 'mp3') {
    t.pre = 12; t.pieces = true;      // enough earlier frames to fill the 511-byte bit reservoir
  } else if (t.codec === 'opus') {
    if (!t.starts) t.spp = Math.round((t.delta || 960) * 48000 / (t.timescale || 48000));
    t.pre = 8; t.pieces = true;       // 160 ms or more: Opus asks for 80 ms to settle
  } else if (t.codec === 'ogg-opus' || t.codec === 'ogg-vorbis') {
    t.pre = 2; t.pieces = true;
  } else if (t.codec === 'pcm') t.pieces = true;
  if (t.edits && t.timescale && t.timescale !== t.sampleRate) {
    t.edits = t.edits.map(e => ({ at: Math.round(e.at * t.sampleRate / t.timescale), length: e.length * t.sampleRate / t.timescale }));
  }
}

class Recording {
  constructor(file, rd, t, opts) {
    this.file = file; this.rd = rd; this.t = t; this.opts = opts;
    this.sampleRate = t.sampleRate; this.channels = t.channels; this.container = t.container;
    this.codec = t.codec.replace('ogg-', ''); this.recordedAt = t.recordedAt;
    this.fileModified = file.lastModified ? new Date(file.lastModified) : undefined;
    this.cache = new Map();
  }
  get segments() { // presentation -> decoded-stream ranges, from the edit list
    if (this._seg) return this._seg;
    const t = this.t;
    const total = t.codec === 'pcm' ? t.chunkStarts[t.chunkStarts.length - 1]
      : t.whole ? t.whole[0].length
      : t.granules ? t.granules[t.granules.length - 1]
      : t.starts ? t.starts[t.starts.length - 1] : t.offsets.length * t.spp;
    this.mediaLength = total;
    const edits = t.edits?.length ? t.edits : [{ at: 0, length: Infinity }];
    let out = 0;
    this._seg = edits.map(e => {
      const at = Math.min(total, e.at), length = Math.max(0, Math.min(total - at, Math.round(e.length)));
      const s = { out, at, length };
      out += length;
      return s;
    }).filter(s => s.length);
    this.length = out;
    return this._seg;
  }
  get duration() { this.segments; return this.length / this.sampleRate; }

  // [startSec, endSec) at the native rate; clipped to the recording.
  async read(startSec, endSec) {
    const a = Math.max(0, Math.round(startSec * this.sampleRate));
    this.segments;
    const b = Math.min(this.length, Math.round(endSec * this.sampleRate));
    return this.readSamples(a, b);
  }
  async readSamples(a, b) {
    const n = Math.max(0, b - a), out = Array.from({ length: this.channels }, () => new Float32Array(n));
    for (const s of this.segments) {
      const from = Math.max(a, s.out), to = Math.min(b, s.out + s.length);
      if (from < to) await this.media(from - s.out + s.at, to - s.out + s.at, out, from - a);
    }
    return out;
  }
  // Fill `out` from decoded-stream samples [a, b), a cached piece at a time.
  async media(a, b, out, w) {
    const { t } = this;
    if (t.whole) { t.whole.forEach((c, i) => out[i].set(c.subarray(a, b), w)); return; }
    if (t.codec === 'pcm') return this.pcm(a, b, out, w);
    this.grid();
    for (let k = this.pieceAt(a); a < b; k++) {
      const piece = await this.piece(k), s = this.edges[k], e = Math.min(b, this.edges[k + 1]);
      for (let c = 0; c < out.length; c++) out[c].set((piece[c] || piece[0]).subarray(a - s, e - s), w);
      w += e - a; a = e;
    }
  }
  grid() { // cut the packets (or Ogg pages) into pieces of about CHUNK seconds
    if (this.cuts) return;
    const { t } = this, n = t.offsets.length, want = CHUNK * this.sampleRate;
    const start = this.startOf = t.granules ? i => i ? t.granules[i - 1] : 0 : t.starts ? i => t.starts[i] : i => i * t.spp;
    this.cuts = [0]; this.edges = [0];
    for (let i = 1; i < n; i++) if (start(i) - this.edges[this.edges.length - 1] >= want) { this.cuts.push(i); this.edges.push(start(i)); }
    this.cuts.push(n); this.edges.push(start(n));
  }
  pieceAt(x) { let lo = 0, hi = this.edges.length - 2; while (lo < hi) { const m = lo + hi + 1 >> 1; if (this.edges[m] <= x) lo = m; else hi = m - 1; } return lo; }
  piece(k) {
    let p = this.cache.get(k);
    if (p) { this.cache.delete(k); this.cache.set(k, p); return p; }
    p = this.decodePiece(k);
    p.catch(() => this.cache.delete(k));
    this.cache.set(k, p);
    while (this.cache.size > (this.cachePieces || 2)) this.cache.delete(this.cache.keys().next().value);
    return p;
  }
  async decodePiece(k) {
    const { t } = this, a = this.cuts[k], b = this.cuts[k + 1], n = this.edges[k + 1] - this.edges[k];
    const from = Math.max(0, a - t.pre), { data, starts } = await this.rd.gather(t.offsets, t.sizes, from, b);
    const lead = this.edges[k] - this.startOf(from), total = lead + n;
    if (t.codec === 'alac') return this.alac(data, starts, n);
    let pcm;
    const list = () => Array.from({ length: starts.length - 1 }, (_, i) => data.subarray(starts[i], starts[i + 1]));
    if (this.useWebCodecs === undefined) this.useWebCodecs = !this.opts.decodeBytes && typeof OfflineAudioContext === 'undefined';
    if (!this.useWebCodecs) {
      let bytes;
      if (t.codec === 'aac') bytes = adts(t, data, starts);
      else if (t.codec === 'mp3') bytes = data;
      else if (t.codec === 'opus') bytes = this.opusFile(list(), from);
      else {
        const base = this.startOf(from), pages = list();
        let seq = t.headerPages.length;
        bytes = join([...t.headerPages.map((p, i) => patchPage(i ? p : noPreskip(p, t), -1, i ? 0 : 2, i)),
          ...pages.map((p, i) => patchPage(p, t.granules[from + i] - base, i === pages.length - 1 ? 4 : 0, seq++))]);
      }
      try { pcm = await this.native(bytes, total); }
      catch (e) {
        if (this.opts.decodeBytes || typeof AudioDecoder === 'undefined' || t.granules) throw this.cannot(e);
        this.useWebCodecs = true;
      }
    }
    if (this.useWebCodecs) {
      if (typeof AudioDecoder === 'undefined' || t.granules) throw this.cannot();
      pcm = await this.webCodecs(list(), total, from).catch(e => { throw this.cannot(e); });
    }
    return pcm.map(c => c.slice(lead, total));
  }
  cannot(cause) {
    return err('UNSUPPORTED', `This browser can't decode ${this.codec.toUpperCase()} audio. Try Chrome, Edge or Safari, or export the recording as MP3 or WAV.`, { cause });
  }

  // decodeAudioData, lined up so index 0 is the first sample of the first packet.
  async native(bytes, total) {
    const decode = this.opts.decodeBytes || browserDecode;
    const pcm = await decode(bytes, this.sampleRate);
    const cal = await calibrate(this.t.codec, decode);
    // Anything missing beyond the decoder's known habits was dropped from the
    // front: decoders skip leading packets they can't finish.
    const lost = total - pcm[0].length - cal.tail;
    if (Math.abs(lost - cal.skip) > 1 && !this.warned && !this.t.granules) {
      this.warned = true;
      this.opts.onWarning?.({ code: 'ALIGN', message: `Decoder returned ${pcm[0].length} samples for ${total}; lined up from the end.` });
    }
    return pcm.map(c => {
      const o = new Float32Array(total);
      if (lost >= 0) o.set(c.subarray(0, total - lost), lost); else o.set(c.subarray(-lost, total - lost));
      return o;
    });
  }
  opusFile(packets, from) {
    const { t } = this, head = t.head.slice();
    view(head).setUint16(10, 0, true);  // no pre-skip: we do our own trimming
    const tags = new Uint8Array(16); tags.set(new TextEncoder().encode('OpusTags'));
    const pages = [oggPage([head], 0, 2, 0), oggPage([tags], 0, 0, 1)];
    const base = this.startOf(from);
    for (let i = 0; i < packets.length;) {
      const j = i; let lace = 0;
      while (i < packets.length && lace + Math.floor(packets[i].length / 255) + 1 <= 255) lace += Math.floor(packets[i++].length / 255) + 1;
      pages.push(oggPage(packets.slice(j, i), this.startOf(from + i) - base, i === packets.length ? 4 : 0, pages.length));
    }
    return join(pages);
  }
  async webCodecs(packets, total, from) {
    const { t } = this, out = Array.from({ length: this.channels }, () => new Float32Array(total));
    const config = { codec: t.codec === 'aac' ? 'mp4a.40.2' : t.codec, sampleRate: t.sampleRate, numberOfChannels: t.channels };
    if (t.codec === 'aac') config.description = t.config;
    if (t.codec === 'opus') { config.description = t.head.slice(); view(config.description).setUint16(10, 0, true); }
    if (!(await AudioDecoder.isConfigSupported(config)).supported) throw new Error('not supported');
    const base = this.startOf(from);
    let failed, w = 0;
    const d = new AudioDecoder({
      error: e => { failed = e; },
      output: a => { // outputs arrive in order and without gaps
        const n = Math.min(a.numberOfFrames, total - w);
        for (let c = 0; c < out.length && n > 0; c++) a.copyTo(out[c].subarray(w, w + n), { planeIndex: Math.min(c, a.numberOfChannels - 1), frameCount: n, format: 'f32-planar' });
        w += a.numberOfFrames; a.close();
      },
    });
    d.configure(config);
    packets.forEach((data, i) => d.decode(new EncodedAudioChunk({ type: 'key', data, timestamp: Math.round((this.startOf(from + i) - base) / t.sampleRate * 1e6) })));
    await d.flush(); d.close();
    if (failed) throw failed;
    const lost = total - w; // a decoder that skipped its priming: line up from the end
    if (lost > 0) out.forEach(c => { c.copyWithin(lost, 0, w); c.fill(0, 0, lost); });
    return out;
  }
  async alac(data, starts, n) {
    const out = Array.from({ length: this.channels }, () => new Float32Array(n));
    let w = 0;
    for (let i = 0; i + 1 < starts.length; i++) {
      const f = this.t.alac.decode(data.subarray(starts[i], starts[i + 1]));
      const m = Math.min(f[0].length, n - w);
      for (let c = 0; c < out.length; c++) out[c].set(f[c].subarray(0, m), w);
      w += this.t.spp;
      if ((i & 255) === 255) await breathe();
    }
    return out;
  }
  async pcm(a, b, out, w) {
    const { t } = this, bytes = t.bits / 8, align = bytes * t.channels, cs = t.chunkStarts;
    let lo = 0, hi = cs.length - 2;
    while (lo < hi) { const m = lo + hi + 1 >> 1; if (cs[m] <= a) lo = m; else hi = m - 1; }
    const max = Math.floor((8 << 20) / align);
    while (a < b) {
      while (cs[lo + 1] <= a) lo++;
      const n = Math.min(b, cs[lo + 1], a + max) - a;
      const d = view(await this.rd.bytes(t.chunkOffsets[lo] + (a - cs[lo]) * align, n * align));
      const get = sampleReader(t, d), have = Math.min(n, Math.floor(d.byteLength / align));
      for (let c = 0; c < t.channels; c++) { const o = out[c]; for (let i = 0, p = c * bytes; i < have; i++, p += align) o[w + i] = get(p); }
      a += n; w += n;
    }
  }

  // The whole recording as mono at `rate`, a block at a time: onBlock(Float32Array, firstSample).
  async stream(rate, onBlock, onProgress) {
    const total = (this.segments, this.length), step = Math.round(CHUNK * this.sampleRate), rs = new Resampler(this.sampleRate, rate);
    let at = 0;
    const emit = async x => { if (x.length) { await onBlock(x, at); at += x.length; } };
    for (let a = 0; a < total; a += step) {
      const ch = await this.readSamples(a, Math.min(total, a + step)), m = ch[0];
      if (ch.length > 1) { const g = 1 / ch.length; for (let i = 0; i < m.length; i++) { let s = 0; for (const c of ch) s += c[i]; m[i] = s * g; } }
      for (let i = 0; i < m.length; i += 220500) { await emit(rs.push(m.subarray(i, i + 220500))); await breathe(); }
      onProgress?.(Math.min(1, (a + step) / total));
    }
    await emit(rs.flush());
    return at;
  }
  // As one array: about 160 MB per hour at 11025 Hz. Prefer stream() on phones.
  async analysis(rate = 11025, onProgress) {
    const out = new Float32Array(Math.ceil(this.duration * rate) + 2);
    const n = await this.stream(rate, (x, at) => out.set(x.subarray(0, out.length - at), at), onProgress);
    return out.subarray(0, Math.min(n, out.length));
  }
}

// Let the page paint between bursts of work.
const breathe = () => new Promise(r => { if (typeof MessageChannel === 'undefined' || typeof document === 'undefined') r(); else { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); } });
const join = list => { const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0)); let w = 0; for (const p of list) { out.set(p, w); w += p.length; } return out; };
function noPreskip(page, t) {
  if (t.codec !== 'ogg-opus') return page;
  const p = page.slice(); view(p).setUint16(27 + p[26] + 10, 0, true); return p;
}
function sampleReader(t, d) {
  const le = t.little;
  if (t.float) return t.bits === 64 ? p => d.getFloat64(p, le) : p => d.getFloat32(p, le);
  if (t.bits === 8) return t.unsigned8 ? p => (d.getUint8(p) - 128) / 128 : p => d.getInt8(p) / 128;
  if (t.bits === 16) return p => d.getInt16(p, le) / 32768;
  if (t.bits === 24) return le ? p => (d.getUint16(p, true) | d.getInt8(p + 2) << 16) / 8388608 : p => (d.getInt8(p) << 16 | d.getUint16(p + 1)) / 8388608;
  return p => d.getInt32(p, le) / 2147483648;
}

async function browserDecode(bytes, rate) {
  // A context at the file's own rate, so the browser doesn't resample.
  const buf = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer.byteLength === bytes.length ? bytes.buffer : bytes.slice().buffer);
  return Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
}

// Browsers may drop samples at the start of a stream (encoder priming). Decode a
// tiny clip with a click at a known place and see where it lands.
const CLIPS = {
  aac: { rate: 44100, click: 7024, length: 15360, data: '//FQQAF//AEYIAf/8VBAAX/8ARggB//xUEABf/wBGCAH//FQQAF//AEYIAf/8VBAAX/8ARggB//xUEABf/wBGEAH//FQQCA//AEYmTQ9v27JvB6Pv9gfHv8e7Xt9vPj4t7jAwcl6syYDHgPFKjeTn2SYAel0d/cIAB+IjH6uTAD73IX2AgAH9SrfR87gu8Gb/EM6AwAGwOH5PBj8BOAG3FkI00hPlkIZZ3P/rJgB6XR39wgAH4iMbpMRdCAAD8jqkAAKO+vAAASEH5YAAK7KRhSgAA//7/ofCf9IAJLUSOHR5EJwAAAAD873i/OMgAAAAAlBhkoK6GCRAojAhkYLQAAAAAAAKxUSA8lImkpkfAm5BYAAAAAAAARjTCM2SRgDqJBKJLJTZQAAAAAAAHsVf/3ceg9JkT6sSAAAAAAAAAAAAOD/8VBAAX/8ARjgB//xUEABf/wBGCAH//FQQAF//AEYIAf/8VBAAX/8ARggB//xUEABf/wBGCAH//FQQAF//AEYIAf/8VBAAX/8ARggB//xUEABf/wBGCAH' },
  mp3: { rate: 44100, click: 7105, length: 14976, data: '//swxAADwAABpAAAACAAADSAAAAETEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//syxEODwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUAvd6wIAAgsABGHkyae+/EOTAYWUAwvTCBAhDxl3pgIQcABGHkwGTTYmm0YeTTYBhacEAAAEHIIOTtiCDghBByYDAZNgGTYghl2xMnbGAAABBYACJJk7aHMIRzwcBhZQDC9MIIZ/d3sP/7MsSHg8AAAaQAAAAgAAA0gAAABAgACEIESAR9iAK6uAgtThU50FBgLshIMMDE+RXOcKJDFDfnRiMOGFBTBf5Fc7xgokMwY/9yMRrHcMOFgJAFgL/ndpG+gEHAjgJMQU1FMy4xMDCqqqqqqqqqqqqqqqqqqqqqqqqqqqqqBCYIhTCpBCGITMPS437M2qlG///VV2Zqp///GbVS2L//+zLEu4PAAAGkAAAAIAAANIAAAAT/6AiSDATUKzfrxozaquyqXG6tUSTATYhRwKwcFJQWFUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//swxLwDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//syxP+ADaUjAjRjAAkPI+wDBCAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7MsTbg8f0+MZcEYAIAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+zLEu4PAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//swxLwDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//syxLuDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7MsS7g8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+zLEu4PAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//swxLwDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV' },
};
const cals = new WeakMap();
function calibrate(codec, decode) {
  const clip = CLIPS[codec];
  if (!clip) return { skip: 0, tail: 0 };
  let m = cals.get(decode);
  if (!m) cals.set(decode, m = {});
  return m[codec] ||= (async () => {
    try {
      const [x] = await decode(Uint8Array.from(atob(clip.data), c => c.charCodeAt(0)), clip.rate);
      let k = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i;
      const skip = clip.click - k;
      return { skip, tail: clip.length - x.length - skip };
    } catch { return { skip: 0, tail: 0 }; }
  })();
}

// Last resort for formats we can't cut up: hold the whole thing, if it fits.
async function wholeFile(file, opts, t) {
  const decode = opts.decodeBytes || (typeof OfflineAudioContext !== 'undefined' && browserDecode);
  if (!decode) throw err('UNSUPPORTED', 'This kind of recording can\'t be opened here. Export it as M4A, MP3 or WAV and try again.');
  const seconds = await mediaSeconds(file), rate = t?.sampleRate || await flacRate(file) || 44100;
  const pcm = (seconds || file.size / 16000) * rate * 4 * (t?.channels || 2);
  const message = `This format can only be opened all at once, which needs about ${Math.round(pcm / 1e6)} MB of memory.`;
  if (pcm > WHOLE_LIMIT && !opts.allowLarge) throw err('TOO_LARGE', message + ' Export it as M4A, MP3 or WAV and try again.', { bytes: pcm });
  opts.onWarning?.({ code: 'WHOLE_FILE', message, bytes: pcm });
  let whole;
  try { whole = await decode(new Uint8Array(await file.arrayBuffer()), rate); }
  catch (cause) { throw err('UNSUPPORTED', 'This browser can\'t open this kind of recording. Export it as M4A, MP3 or WAV and try again.', { cause }); }
  return { codec: t?.codec || 'unknown', container: t?.container || 'other', sampleRate: rate, channels: whole.length, whole, recordedAt: t?.recordedAt };
}
async function flacRate(file) {
  const b = new Uint8Array(await file.slice(0, 21).arrayBuffer());
  return fourcc(b, 0) === 'fLaC' && (b[18] << 12 | b[19] << 4 | b[20] >> 4);
}
function mediaSeconds(file) {
  if (typeof document === 'undefined') return 0;
  return new Promise(done => {
    const a = document.createElement('audio'), url = URL.createObjectURL(file);
    const end = v => { URL.revokeObjectURL(url); done(isFinite(v) ? v : 0); };
    a.preload = 'metadata'; a.onloadedmetadata = () => end(a.duration); a.onerror = () => end(0); a.src = url;
    setTimeout(() => end(0), 8000);
  });
}
