// WAV, MP3, Ogg and WebM: find where the audio is without reading it all into memory.
import { fourcc, view, NumList } from './reader.js';
import { opusHead } from './mp4.js';

const u64le = (v, o) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 4294967296;

export async function parseWav(rd) {
  const head = await rd.bytes(0, 12), big = fourcc(head, 0) !== 'RIFF';
  let o = 12, fmt, size64;
  while (o + 8 <= rd.size) {
    const h = await rd.bytes(o, 8), type = fourcc(h, 0);
    let size = view(h).getUint32(4, true);
    if (type === 'ds64') size64 = u64le(view(await rd.bytes(o + 8, 24)), 8);
    if (type === 'fmt ') {
      const v = view(await rd.bytes(o + 8, size));
      let tag = v.getUint16(0, true);
      if (tag === 0xfffe) tag = v.getUint16(24, true);
      fmt = { tag, channels: v.getUint16(2, true), sampleRate: v.getUint32(4, true), align: v.getUint16(12, true), bits: v.getUint16(14, true) };
    }
    if (type === 'data') {
      // A recorder that was cut off leaves 0 or 0xffffffff here: use what's in the file.
      if (size === 0xffffffff && big && size64) size = size64;
      const room = rd.size - o - 8, truncated = size > room && size !== 0xffffffff;
      if (!size || size > room) size = room;
      if (!fmt || ![1, 3].includes(fmt.tag)) throw Object.assign(new Error('Compressed WAV'), { code: 'EXOTIC' });
      const bytes = fmt.align || fmt.channels * fmt.bits / 8, frames = Math.floor(size / bytes);
      return { codec: 'pcm', container: 'wav', sampleRate: fmt.sampleRate, channels: fmt.channels, bits: bytes / fmt.channels * 8, float: fmt.tag === 3, little: true, unsigned8: true, truncated,
        chunkOffsets: new Float64Array([o + 8]), chunkStarts: new Float64Array([0, frames]) };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('This WAV file has no audio in it.');
}

const KBPS = {
  1: { 1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], 2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] },
  2: { 1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], 3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] },
};
export function mp3Header(b, o) {
  if (b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return;
  const ver = b[o + 1] >> 3 & 3, layer = 4 - (b[o + 1] >> 1 & 3), br = b[o + 2] >> 4, sr = b[o + 2] >> 2 & 3;
  if (ver === 1 || layer !== 3 || br === 0 || br === 15 || sr === 3) return;
  const rate = [44100, 48000, 32000][sr] / (ver === 3 ? 1 : ver === 2 ? 2 : 4), v1 = ver === 3;
  const kbps = KBPS[v1 ? 1 : 2][3][br], samples = v1 ? 1152 : 576;
  return { rate, v1, samples, channels: b[o + 3] >> 6 === 3 ? 1 : 2, size: Math.floor(samples / 8 * kbps * 1000 / rate) + (b[o + 2] >> 1 & 1), key: (b[o + 1] & 0x1e) << 8 | b[o + 2] & 12 };
}

export async function parseMp3(rd, onProgress) {
  let o = 0;
  const id3 = await rd.bytes(0, 10);
  if (fourcc(id3, 0).startsWith('ID3')) o = 10 + (id3[6] << 21 | id3[7] << 14 | id3[8] << 7 | id3[9]) + (id3[5] & 16 ? 10 : 0);
  const offsets = new NumList(), sizes = new NumList(Uint32Array);
  let first, promised = 0, delay = 0, pad = 0, tagged = false, synced = false;
  while (o + 4 <= rd.size) {
    const b = await rd.bytes(o, 1 << 20);
    let p = 0;
    for (;;) {
      const f = p + 4 <= b.length && mp3Header(b, p);
      if (f && (!first || f.key === first.key)) {
        // While hunting for the start, only believe a header that another one follows.
        if (!first || !synced) {
          if (p + f.size + 4 > b.length && o + p + f.size + 4 <= rd.size) break;
          const g = mp3Header(b, p + f.size);
          if (g ? g.key !== f.key : o + p + f.size + 4 <= rd.size) { p++; continue; }
        }
        if (o + p + f.size > rd.size) { p = b.length; break; }
        if (p + Math.min(f.size, 200) > b.length) break;
        if (!first) {
          first = f;
          const x = p + 4 + (f.v1 ? (f.channels === 1 ? 17 : 32) : (f.channels === 1 ? 9 : 17)), tag = fourcc(b, x);
          const vbri = fourcc(b, p + 36) === 'VBRI';
          if (tag === 'Xing' || tag === 'Info' || vbri) { // index frame, holds no audio
            if (!vbri) {
              if (b[x + 7] & 1) promised = view(b).getUint32(x + 8);
              const fl = b[x + 7], l = x + 8 + (fl & 1 ? 4 : 0) + (fl & 2 ? 4 : 0) + (fl & 4 ? 100 : 0) + (fl & 8 ? 4 : 0);
              if (/^(LAME|Lavc|Lavf|L3\.9)/.test(fourcc(b, l))) { delay = b[l + 21] << 4 | b[l + 22] >> 4; pad = (b[l + 22] & 15) << 8 | b[l + 23]; tagged = true; }
            }
            p += f.size; synced = true; continue;
          }
        }
        offsets.push(o + p); sizes.push(f.size); synced = true; p += f.size;
      } else if (p + 4 > b.length) break;
      else { synced = false; p++; }
    }
    if (p === 0) break;
    o += p;
    onProgress?.(o / rd.size);
  }
  if (!first || !offsets.n) throw new Error('No MP3 audio found in this file.');
  const t = { codec: 'mp3', container: 'mp3', sampleRate: first.rate, channels: first.channels, spp: first.samples, offsets: offsets.done(), sizes: sizes.done(), edits: [], truncated: offsets.n < promised * 0.99 };
  // LAME's gapless figures: 529 samples of decoder delay on top of the encoder's.
  if (tagged) t.edits = [{ at: delay + 529, length: t.offsets.length * t.spp - delay - pad }];
  return t;
}

const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r << 1 ^ (r < 0 ? 0x04c11db7 : 0); t[i] = r; } return t; })();
function seal(page) {
  const v = view(page); v.setUint32(22, 0, true);
  let c = 0; for (let i = 0; i < page.length; i++) c = c << 8 ^ CRC[(c >>> 24) ^ page[i]];
  v.setUint32(22, c >>> 0, true);
  return page;
}
export function oggPage(packets, granule, flags, seq) {
  const lace = [];
  for (const p of packets) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); }
  const len = packets.reduce((a, p) => a + p.length, 0), out = new Uint8Array(27 + lace.length + len), v = view(out);
  out.set([79, 103, 103, 83, 0, flags]); v.setUint32(6, granule % 4294967296, true); v.setUint32(10, Math.floor(granule / 4294967296), true);
  v.setUint32(14, 1, true); v.setUint32(18, seq, true); out[26] = lace.length; out.set(lace, 27);
  let w = 27 + lace.length;
  for (const p of packets) { out.set(p, w); w += p.length; }
  return seal(out);
}
export function patchPage(page, granule, flags, seq) {
  const out = page.slice(), v = view(out);
  if (granule >= 0) { v.setUint32(6, granule % 4294967296, true); v.setUint32(10, Math.floor(granule / 4294967296), true); }
  out[5] = out[5] & 1 | flags; v.setUint32(18, seq, true);
  return seal(out);
}

// Ogg keeps whole pages: a chunk is the header pages plus a run of audio pages.
export async function parseOgg(rd, onProgress) {
  const offsets = new NumList(), sizes = new NumList(Uint32Array), granules = new NumList();
  let o = 0, serial, t, headerPages = [], headerPackets = 0, need = 0;
  while (o + 27 <= rd.size) {
    const h = await rd.bytes(o, 27 + 255);
    if (fourcc(h, 0) !== 'OggS') { o++; continue; }
    const v = view(h), segs = h[26];
    let body = 0, ends = 0;
    for (let i = 0; i < segs; i++) { body += h[27 + i]; if (h[27 + i] < 255) ends++; }
    const size = 27 + segs + body, id = v.getUint32(14, true);
    if (o + size > rd.size) break;
    if (h[5] & 2 && !t) {
      const p = (await rd.bytes(o, size)).subarray(27 + segs), pv = view(p);
      if (fourcc(p, 0) === 'Opus') { t = { codec: 'ogg-opus', sampleRate: 48000, channels: p[9], preskip: pv.getUint16(10, true) }; need = 2; }
      else if (p[0] === 1 && fourcc(p, 1) === 'vorb') { t = { codec: 'ogg-vorbis', sampleRate: pv.getUint32(12, true), channels: p[11], preskip: 0 }; need = 3; }
      if (t) serial = id;
    }
    if (t && id === serial) {
      if (headerPackets < need) { headerPages.push((await rd.bytes(o, size)).slice()); headerPackets += ends; }
      else {
        const g = u64le(v, 6);
        offsets.push(o); sizes.push(size);
        granules.push(g > 2 ** 60 ? (granules.n ? granules.a[granules.n - 1] : 0) : g);
      }
    }
    o += size;
    if ((offsets.n & 1023) === 0) onProgress?.(o / rd.size);
  }
  if (!t || !offsets.n) throw Object.assign(new Error('Unknown Ogg audio'), { code: 'EXOTIC' });
  const g = granules.done();
  return { ...t, container: 'ogg', offsets: offsets.done(), sizes: sizes.done(), granules: g, headerPages, edits: [{ at: t.preskip, length: Infinity }] };
}

// WebM with Opus (what browsers and some Android recorders write).
export async function parseWebm(rd, onProgress) {
  const vint = (b, p, keep) => { let n = 1, m = 128; while (n <= 8 && !(b[p] & m)) { m >>= 1; n++; } let x = keep ? b[p] : b[p] & (m - 1), ones = x === m - 1; for (let i = 1; i < n; i++) { x = x * 256 + b[p + i]; ones = ones && b[p + i] === 255; } return [x, n, !keep && ones]; };
  const MASTER = new Set([0x18538067, 0x1654ae6b, 0xae, 0xe1, 0x1f43b675, 0xa0]);
  const offsets = new NumList(), sizes = new NumList(Uint32Array), starts = new NumList(), tracks = [];
  let o = 0, cur, pick, created, clock = 0;
  while (o + 2 <= rd.size) {
    const b = await rd.bytes(o, 16);
    const [id, a] = vint(b, 0, true), [size0, c, unknown] = vint(b, a);
    if (a > 4 || c > 8) break;
    const body = o + a + c, size = unknown ? rd.size - body : size0;
    if (id === 0xae) tracks.push(cur = {});
    if (id === 0x1f43b675 && !pick) pick = tracks.find(t => t.kind === 2);
    if (MASTER.has(id)) { o = body; continue; }
    const get = async () => rd.bytes(body, size), int = async () => (await get()).reduce((x, y) => x * 256 + y, 0);
    if (id === 0xd7) cur.num = await int();
    if (id === 0x83) cur.kind = await int();
    if (id === 0x86) cur.codec = new TextDecoder().decode(await get());
    if (id === 0x63a2) cur.priv = (await get()).slice();
    if (id === 0x9f) cur.channels = await int();
    if (id === 0x4461) created = new Date(Date.UTC(2001, 0, 1) + Number(view(await rd.bytes(body, 8)).getBigInt64(0)) / 1e6);
    if ((id === 0xa3 || id === 0xa1) && pick) {
      const h = await rd.bytes(body, 12), [num, k] = vint(h, 0);
      if (num === pick.num) {
        if (h[k + 2] & 6) throw Object.assign(new Error('Laced WebM'), { code: 'EXOTIC' });
        offsets.push(body + k + 3); sizes.push(size - k - 3);
        starts.push(clock); clock += opusSamples(h, k + 3);
        if ((offsets.n & 4095) === 0) onProgress?.(o / rd.size);
      }
    }
    o = body + size;
  }
  if (!pick || pick.codec !== 'A_OPUS' || !offsets.n) throw Object.assign(new Error('Unknown WebM audio'), { code: 'EXOTIC' });
  starts.push(clock);
  const head = pick.priv && pick.priv.length >= 19 ? pick.priv : opusHead(pick.channels || 1);
  return { codec: 'opus', container: 'webm', sampleRate: 48000, channels: head[9], head, offsets: offsets.done(), sizes: sizes.done(), starts: starts.done(), edits: [{ at: view(head).getUint16(10, true), length: Infinity }], recordedAt: created };
}

export function opusSamples(b, o) {
  const c = b[o] >> 3, k = b[o] & 3;
  const ms = c < 12 ? [10, 20, 40, 60][c & 3] : c < 16 ? [10, 20][c & 1] : [2.5, 5, 10, 20][c & 3];
  return ms * 48 * (k === 0 ? 1 : k < 3 ? 2 : b[o + 1] & 63);
}
