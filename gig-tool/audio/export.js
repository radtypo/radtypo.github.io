// Files out: 16-bit WAV (dithered), MP3 with ID3v2.4 tags, ZIP, CUE sheet, set list.
// Everything is written in pieces, so no song is ever held whole as audio.
import { Mp3Encoder } from './vendor/lamejs/lamejs.js'; // LAME, LGPL: see vendor/lamejs/NOTICE.txt

const utf8 = s => new TextEncoder().encode(s);
export function safeName(s, fallback = 'untitled') {
  const t = String(s ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '');
  // File systems count bytes, up to 255 a name: stop at 100, never halfway through a character.
  let out = '', n = 0; for (const c of t) { n += utf8(c).length; if (n > 100) break; out += c; }
  return out.trim() || fallback;
}

// Where finished audio goes while it's being written: the browser's private disk space
// when there is any (workers only), otherwise Blobs, which may stay in memory. If that space
// runs out halfway, what's written stays there and the rest of the song goes into Blobs.
export async function openSink(folder, name) {
  if (folder && globalThis.FileSystemFileHandle?.prototype.createSyncAccessHandle) try {
    const dir = await (await tempRoot(true)).getDirectoryHandle(folder, { create: true });
    const file = await dir.getFileHandle(name, { create: true }), h = await file.createSyncAccessHandle();
    h.truncate(0);
    let at = 0, rest = null;
    const shut = () => { try { h.truncate(at); h.flush(); } finally { h.close(); } };
    return {
      write(b) {
        if (rest) { rest.push(new Blob([b])); return; }
        try { if (h.write(b, { at }) === b.byteLength) { at += b.byteLength; return; } } catch { /* full */ }
        shut(); rest = [new Blob([b])];
      },
      async finish() { if (rest) return new Blob([await file.getFile(), ...rest]); shut(); return file.getFile(); },
      cancel() { try { h.close(); } catch {} },
    };
  } catch { /* private window, sandboxed frame, no space: use Blobs */ }
  const parts = [];
  return { write(b) { parts.push(new Blob([b])); }, async finish() { return new Blob(parts); }, cancel() {} };
}
const tempRoot = async create => (await navigator.storage.getDirectory()).getDirectoryHandle('gig-tool-temp', { create });
// A job holds a lock named after its folder for as long as its page is open, so another tab can tell
// working files from leftovers. Returns a function that lets go.
export function holdTemp(folder) {
  let free; const until = new Promise(r => { free = r; });
  globalThis.navigator?.locks?.request(`gig-tool-temp/${folder}`, () => until).catch(() => {});
  return free;
}
// Delete one job's files, or every job's that no open page is using (without locks: older than a day,
// going by the timestamp folder names start with).
export async function clearTemp(folder) {
  try {
    const root = await tempRoot(false), locks = globalThis.navigator?.locks, held = locks && new Set((await locks.query()).held.map(l => l.name));
    const old = name => held ? !held.has(`gig-tool-temp/${name}`) : Date.now() - parseInt(name, 10) > 864e5;
    for await (const name of root.keys()) if (folder ? name === folder : old(name)) await root.removeEntry(name, { recursive: true }).catch(() => {});
  } catch { /* nothing there */ }
}

// Float -> 16-bit with TPDF dither (two uniform randoms, +-1 step in all).
export class Quantiser {
  constructor(seed = 0x2545f491) { this.s = seed; }
  run(ch) {
    let s = this.s;
    const next = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
    const out = ch.map(x => {
      const o = new Int16Array(x.length);
      for (let i = 0; i < x.length; i++) {
        const v = Math.round(x[i] * 32767 + next() - next());
        o[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
      }
      return o;
    });
    this.s = s;
    return out;
  }
}

export class WavWriter {
  constructor(channels, rate, sink) { this.channels = channels; this.rate = rate; this.sink = sink; this.bytes = 0; }
  push(pcm) { // Int16Array per channel
    const c = pcm.length, o = new Int16Array(pcm[0].length * c);
    pcm.forEach((x, k) => { for (let i = 0, j = k; i < x.length; i++, j += c) o[j] = x[i]; });
    this.sink.write(o); this.bytes += o.byteLength;
  }
  async finish(tags = {}) { return wavFile(this.channels, this.rate, this.bytes, await this.sink.finish(), tags); }
}
function wavFile(channels, rate, bytes, body, tags) {
    const info = [['INAM', tags.title], ['IART', tags.artist], ['IPRD', tags.album], ['ICRD', tags.year], ['ITRK', tags.track]].filter(x => x[1]);
    const items = info.map(([id, v]) => { const t = utf8(String(v)), n = t.length + 1, b = new Uint8Array(8 + n + (n & 1)); b.set(utf8(id)); new DataView(b.buffer).setUint32(4, n, true); b.set(t, 8); return b; });
    const listLen = items.reduce((n, b) => n + b.length, 4), list = new Uint8Array(8); list.set(utf8('LIST')); new DataView(list.buffer).setUint32(4, listLen, true);
    const h = new Uint8Array(44), v = new DataView(h.buffer), extra = items.length ? 8 + listLen : 0;
    h.set(utf8('RIFF')); v.setUint32(4, 36 + bytes + extra, true); h.set(utf8('WAVEfmt '), 8);
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, rate, true);
    v.setUint32(28, rate * channels * 2, true); v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
    h.set(utf8('data'), 36); v.setUint32(40, bytes, true);
    return new Blob([h, body, ...(items.length ? [list, utf8('INFO'), ...items] : [])], { type: 'audio/wav' });
}
// The same sound under new tags. mp3 and wav are files made by the writers here.
export async function retagMp3(mp3, tags, cover) {
  const h = new Uint8Array(await mp3.slice(0, 10).arrayBuffer());
  return new Blob([id3v24(tags, cover), mp3.slice(10 + (h[6] << 21 | h[7] << 14 | h[8] << 7 | h[9]))], { type: 'audio/mpeg' });
}
export async function retagWav(wav, tags) {
  const v = new DataView(await wav.slice(0, 44).arrayBuffer()), bytes = v.getUint32(40, true);
  return wavFile(v.getUint16(22, true), v.getUint32(24, true), bytes, wav.slice(44, 44 + bytes), tags);
}

export class Mp3Writer {
  constructor(channels, rate, kbps, sink) {
    this.enc = new Mp3Encoder(channels, rate, kbps); this.sink = sink; this.n = 0; this.bytes = 0;
    Object.assign(this, { channels, rate, kbps });
  }
  add(b) { if (b.length) { if (!this.head) this.head = b.slice(0, 4); this.sink.write(b); this.bytes += b.length; } }
  push(pcm) {
    const n = pcm[0].length;
    for (let i = 0; i < n; i += 1152 * 32) {
      const j = Math.min(n, i + 1152 * 32);
      this.add(this.enc.encodeBuffer(pcm[0].subarray(i, j), (pcm[1] || pcm[0]).subarray(i, j)));
    }
    this.n += n;
  }
  async finish(tags = {}, cover) {
    this.add(this.enc.flush());
    return new Blob([id3v24(tags, cover), this.infoFrame(), await this.sink.finish()], { type: 'audio/mpeg' });
  }
  // The "Info" frame lamejs leaves out: players use it to cut the encoder's
  // padding, so songs that run together stay gapless and lengths read right.
  infoFrame() {
    const h = this.head, v1 = (h[1] >> 3 & 3) === 3, spp = v1 ? 1152 : 576;
    const size = Math.floor(spp / 8 * this.kbps * 1000 / this.rate), frames = Math.round(this.bytes / (spp / 8 * this.kbps * 1000 / this.rate));
    const b = new Uint8Array(size), v = new DataView(b.buffer), mono = h[3] >> 6 === 3;
    b.set(h); b[2] &= ~2; // no padding byte
    const x = 4 + (v1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    b.set(utf8('Info'), x); v.setUint32(x + 4, 7); v.setUint32(x + 8, frames); v.setUint32(x + 12, this.bytes + size);
    for (let i = 0; i < 100; i++) b[x + 16 + i] = Math.floor(i * 2.56);
    const l = x + 116, delay = 576, pad = Math.max(0, Math.min(4095, frames * spp - this.n - delay));
    b.set(utf8('LAME3.98r'), l);
    b[l + 21] = delay >> 4; b[l + 22] = (delay & 15) << 4 | pad >> 8; b[l + 23] = pad & 255;
    v.setUint32(l + 28, this.bytes + size);
    v.setUint16(l + 34, crc16(b.subarray(0, l + 34)));
    return b;
  }
}
function crc16(b) { let c = 0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >> 1 ^ 0xa001 : c >> 1; } return c; }

export function id3v24({ title, artist, album, track, total, year, comment } = {}, cover) {
  const syncsafe = n => [n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127];
  const frame = (id, body) => { const b = new Uint8Array(10 + body.length); b.set(utf8(id)); b.set(syncsafe(body.length), 4); b.set(body, 10); return b; };
  const text = (id, v) => v == null || v === '' ? [] : [frame(id, new Uint8Array([3, ...utf8(String(v))]))];
  const frames = [...text('TIT2', title), ...text('TPE1', artist), ...text('TPE2', artist), ...text('TALB', album),
    ...text('TRCK', track && (total ? `${track}/${total}` : track)), ...text('TDRC', year),
    ...(comment ? [frame('COMM', new Uint8Array([3, 101, 110, 103, 0, ...utf8(comment)]))] : [])];
  if (cover?.data) { const m = utf8(cover.mime || 'image/jpeg'), b = new Uint8Array(4 + m.length + cover.data.length); b[0] = 3; b.set(m, 1); b[2 + m.length] = 3; b.set(cover.data, 4 + m.length); frames.push(frame('APIC', b)); }
  const n = frames.reduce((s, f) => s + f.length, 0), out = new Uint8Array(10 + n);
  out.set([73, 68, 51, 4, 0, 0, ...syncsafe(n)]);
  let w = 10; for (const f of frames) { out.set(f, w); w += f.length; }
  return out;
}

// ZIP without compression (audio doesn't shrink). Entries are Blobs, read back in 4 MB
// pieces for their checksums, so memory stays flat. Zip64 past 4 GB or 65,535 files.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
export class ZipWriter {
  constructor(date = new Date()) { this.parts = []; this.dir = []; this.at = 0; this.date = date; }
  async add(name, data, onProgress) {
    const blob = data instanceof Blob ? data : new Blob([data]), size = blob.size;
    let c = -1;
    for (let o = 0; o < size; o += 4 << 20) {
      const b = new Uint8Array(await blob.slice(o, o + (4 << 20)).arrayBuffer());
      for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ c >>> 8;
      onProgress?.(Math.min(1, (o + (4 << 20)) / size));
    }
    this.entry(utf8(name), (c ^ -1) >>> 0, size, blob);
  }
  entry(name, crc, size, blob) {
    const d = this.date, time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate();
    const big = size >= 0xffffffff, far = this.at >= 0xffffffff;
    const fields = (v, o) => { v.setUint16(o, big || far ? 45 : 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, day, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, big ? 0xffffffff : size, true); v.setUint32(o + 18, big ? 0xffffffff : size, true); v.setUint16(o + 22, name.length, true); };
    const local = new Uint8Array(30 + name.length + (big ? 20 : 0)), v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true); fields(v, 4); local.set(name, 30);
    const u64 = (w, o, n) => w.setBigUint64(o, BigInt(n), true);
    if (big) { const x = 30 + name.length; v.setUint16(28, 20, true); v.setUint16(x, 1, true); v.setUint16(x + 2, 16, true); u64(v, x + 4, size); u64(v, x + 12, size); }
    const n = (big ? 16 : 0) + (far ? 8 : 0), cd = new Uint8Array(46 + name.length + (n ? 4 + n : 0)), w = new DataView(cd.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 45, true); fields(w, 6); w.setUint32(42, far ? 0xffffffff : this.at, true); cd.set(name, 46);
    if (n) { let x = 46 + name.length; w.setUint16(30, 4 + n, true); w.setUint16(x, 1, true); w.setUint16(x + 2, n, true); x += 4; if (big) { u64(w, x, size); u64(w, x + 8, size); x += 16; } if (far) u64(w, x, this.at); }
    this.parts.push(local, blob); this.dir.push(cd); this.at += local.length + size;
  }
  finish() {
    const n = this.dir.length, size = this.dir.reduce((s, d) => s + d.length, 0), at = this.at, end = [];
    const big = at >= 0xffffffff || size >= 0xffffffff || n >= 0xffff;
    if (big) {
      const e = new DataView(new ArrayBuffer(76));
      e.setUint32(0, 0x06064b50, true); e.setBigUint64(4, 44n, true); e.setUint16(12, 45, true); e.setUint16(14, 45, true);
      e.setBigUint64(24, BigInt(n), true); e.setBigUint64(32, BigInt(n), true); e.setBigUint64(40, BigInt(size), true); e.setBigUint64(48, BigInt(at), true);
      e.setUint32(56, 0x07064b50, true); e.setBigUint64(64, BigInt(at + size), true); e.setUint32(72, 1, true);
      end.push(e.buffer);
    }
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, big ? 0xffff : n, true); e.setUint16(10, big ? 0xffff : n, true);
    e.setUint32(12, big ? 0xffffffff : size, true); e.setUint32(16, big ? 0xffffffff : at, true);
    return new Blob([...this.parts, ...this.dir, ...end, e.buffer], { type: 'application/zip' });
  }
}

const clock = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

// CUE sheet. Give `file` for one long recording (start times inside it), or each
// track its own `file` for a folder of songs.
export function cueSheet({ artist, album, year, file, tracks }) {
  const q = s => `"${String(s ?? '').replace(/"/g, "'").replace(/\s+/g, ' ')}"`;
  const type = f => /\.mp3$/i.test(f) ? 'MP3' : 'WAVE';
  const at = s => { const f = Math.round(s * 75); return [Math.floor(f / 4500), Math.floor(f / 75) % 60, f % 75].map(n => String(n).padStart(2, '0')).join(':'); };
  const out = [];
  if (year) out.push(`REM DATE ${year}`);
  if (artist) out.push(`PERFORMER ${q(artist)}`);
  if (album) out.push(`TITLE ${q(album)}`);
  if (file) out.push(`FILE ${q(file)} ${type(file)}`);
  tracks.forEach((t, i) => {
    if (!file) out.push(`FILE ${q(t.file)} ${type(t.file)}`);
    out.push(`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`, `    TITLE ${q(t.title)}`, `    PERFORMER ${q(t.artist || artist)}`, `    INDEX 01 ${at(file ? t.start : 0)}`);
  });
  return out.join('\r\n') + '\r\n';
}

// Set list: number, start time in the recording, title, and clock time if known.
export function setListText({ artist, album, venue, date, startedAt, tracks }) {
  const head = [[artist, album].filter(Boolean).join(': '), [venue, date].filter(Boolean).join(', ')].filter(Boolean), pad = String(tracks.length).length;
  const wide = Math.max(...tracks.map(t => clock(t.start).length), 4);
  const lines = tracks.map((t, i) => {
    const when = startedAt ? new Date(+startedAt + t.start * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    return `${String(i + 1).padStart(pad)}. ${clock(t.start).padStart(wide)}  ${t.title || 'untitled'}${t.end ? ` (${clock(t.end - t.start)})` : ''}${when ? `  ${when}` : ''}`;
  });
  return [...head, head.length ? '' : null, ...lines].filter(x => x !== null).join('\n') + '\n';
}
