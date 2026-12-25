// MP4 / M4A / MOV demuxer: finds the audio track and where every packet is.
// Handles moov at start or end, stco/co64, QuickTime sound descriptions,
// edit lists (encoder priming, trimmed memos) and fragmented files.
import { fourcc, view, NumList } from './reader.js';

const u64 = (v, o) => v.getUint32(o) * 4294967296 + v.getUint32(o + 4);
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'moof', 'traf', 'udta', 'wave']);
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function* boxes(b, start = 0, end = b.length) {
  const v = view(b);
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o), head = 8;
    if (size === 1) { if (o + 16 > end) return; size = u64(v, o + 8); head = 16; }
    else if (size === 0) size = end - o;
    if (size < head || o + size > end) return;
    yield { type: fourcc(b, o + 4), start: o, body: o + head, end: o + size };
    o += size;
  }
}
const child = (b, box, type) => { for (const c of boxes(b, box.body, box.end)) if (c.type === type) return c; };
const path = (b, box, ...types) => types.reduce((p, t) => p && child(b, p, t), box);
const all = (b, box, type) => [...boxes(b, box.body, box.end)].filter(c => c.type === type);

export async function parseMp4(rd) {
  let moov, moovBuf, offset = 0, audio, brand = '';
  const moofs = [];
  while (offset + 8 <= rd.size) {
    const h = await rd.bytes(offset, 16);
    if (h.length < 8) break;
    const v = view(h), type = fourcc(h, 4);
    let size = v.getUint32(0);
    if (size === 1) size = u64(v, 8); else if (size === 0) size = rd.size - offset;
    if (size < 8) break;
    if (type === 'ftyp') brand = fourcc(await rd.bytes(offset + 8, 4), 0);
    if (type === 'moov') { moovBuf = (await rd.bytes(offset, size)).slice(); moov = [...boxes(moovBuf)][0]; }
    if (type === 'moof') moofs.push([offset, size]);
    offset += size;
  }
  if (!moov) {
    throw Object.assign(new Error('This recording has no index (the "moov" part is missing). It usually means the phone stopped before the file was saved, so it can\'t be opened.'), { code: 'NO_MOOV' });
  }
  const mvhd = child(moovBuf, moov, 'mvhd'), mv = view(moovBuf);
  const long = moovBuf[mvhd.body] === 1;
  const created = long ? u64(mv, mvhd.body + 4) : mv.getUint32(mvhd.body + 4);
  const movieScale = mv.getUint32(mvhd.body + (long ? 20 : 12));

  const tracks = all(moovBuf, moov, 'trak').map(t => parseTrack(moovBuf, t, movieScale)).filter(Boolean);
  // First enabled track we can decode ourselves; phones may add extra ones (spatial audio, metadata).
  const known = t => ['aac', 'alac', 'opus', 'pcm'].includes(t.codec);
  audio = tracks.find(t => t.enabled && known(t)) || tracks.find(known) || tracks[0];
  if (!audio) throw Object.assign(new Error('There is no sound in this file.'), { code: 'NO_AUDIO' });

  if (moofs.length) await readFragments(rd, moovBuf, moov, moofs, audio);
  audio.container = brand.trim() === 'qt' ? 'mov' : /^M4A/.test(brand) ? 'm4a' : 'mp4';
  audio.recordedAt = appleDate(moovBuf, moov) || macDate(created);
  audio.fragmented = moofs.length > 0;
  return audio;
}

// Seconds since 1904, UTC. Zero, or a date before phones, means "not set".
function macDate(sec) {
  const d = new Date((sec - 2082844800) * 1000);
  return sec && d.getUTCFullYear() >= 2005 && d.getUTCFullYear() < 2100 ? d : undefined;
}

// iPhone videos carry com.apple.quicktime.creationdate, e.g. 2026-05-02T21:04:10+0100.
function appleDate(b, moov) {
  const metas = [child(b, moov, 'meta'), path(b, moov, 'udta', 'meta')].filter(Boolean);
  for (const m of metas) {
    const text = new TextDecoder('latin1').decode(b.subarray(m.body, m.end));
    if (!text.includes('com.apple.quicktime.creationdate')) continue;
    const s = text.match(/(20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d)([+-]\d\d):?(\d\d)|(20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d)Z/);
    if (s) { const d = new Date(s[4] ? s[4] + 'Z' : `${s[1]}${s[2]}:${s[3]}`); if (!isNaN(d)) return d; }
  }
}

function parseTrack(b, trak, movieScale) {
  const v = view(b), mdia = child(b, trak, 'mdia'), hdlr = mdia && child(b, mdia, 'hdlr');
  if (!hdlr || fourcc(b, hdlr.body + 8) !== 'soun') return;
  const tkhd = child(b, trak, 'tkhd'), mdhd = child(b, mdia, 'mdhd');
  const stbl = path(b, mdia, 'minf', 'stbl'), stsd = stbl && child(b, stbl, 'stsd');
  if (!stsd) return;
  const entry = boxes(b, stsd.body + 8, stsd.end).next().value;
  if (!entry) return;
  const t = {
    id: v.getUint32(tkhd.body + (b[tkhd.body] === 1 ? 20 : 12)),
    enabled: !!(b[tkhd.body + 3] & 1),
    timescale: v.getUint32(mdhd.body + (b[mdhd.body] === 1 ? 20 : 12)),
    format: entry.type, codec: entry.type,
  };
  soundDescription(b, v, entry, t);

  // Sample tables
  const stts = child(b, stbl, 'stts');
  let best = 0, total = 0;
  if (stts) for (let i = 0, n = v.getUint32(stts.body + 4); i < n; i++) {
    const c = v.getUint32(stts.body + 8 + i * 8), d = v.getUint32(stts.body + 12 + i * 8);
    total += c * d;
    if (c > best) { best = c; t.delta = d; } // commonest: Android jitters the odd one by a tick
  }
  t.mediaDuration = total;
  const co = child(b, stbl, 'stco') || child(b, stbl, 'co64'), wide = co && co.type === 'co64';
  const nChunks = co ? v.getUint32(co.body + 4) : 0;
  const chunk = i => wide ? u64(v, co.body + 8 + i * 8) : v.getUint32(co.body + 8 + i * 4);
  const stsc = child(b, stbl, 'stsc'), runs = [];
  if (stsc) for (let i = 0, n = v.getUint32(stsc.body + 4); i < n; i++) runs.push([v.getUint32(stsc.body + 8 + i * 12) - 1, v.getUint32(stsc.body + 12 + i * 12)]);
  const stsz = child(b, stbl, 'stsz');
  const same = stsz ? v.getUint32(stsz.body + 4) : 0, count = stsz ? v.getUint32(stsz.body + 8) : 0;

  if (t.codec === 'pcm') { // one "sample" per frame: keep chunks, not samples
    t.chunkOffsets = new Float64Array(nChunks); t.chunkStarts = new Float64Array(nChunks + 1);
    let r = 0, f = 0;
    for (let c = 0; c < nChunks; c++) {
      while (r + 1 < runs.length && runs[r + 1][0] <= c) r++;
      t.chunkOffsets[c] = chunk(c); t.chunkStarts[c] = f; f += runs[r][1];
    }
    t.chunkStarts[nChunks] = f;
  } else {
    const offsets = new NumList(), sizes = new NumList(Uint32Array);
    let r = 0, s = 0;
    for (let c = 0; c < nChunks && s < count; c++) {
      while (r + 1 < runs.length && runs[r + 1][0] <= c) r++;
      let o = chunk(c);
      for (let k = 0; k < runs[r][1] && s < count; k++, s++) {
        const z = same || v.getUint32(stsz.body + 12 + s * 4);
        offsets.push(o); sizes.push(z); o += z;
      }
    }
    t.offsets = offsets; t.sizes = sizes;
  }

  // Edit list, in media timescale units. Empty edits (a delay against the video) are dropped.
  const elst = path(b, trak, 'edts', 'elst');
  t.edits = [];
  if (elst) {
    const w = b[elst.body] === 1;
    for (let i = 0, n = v.getUint32(elst.body + 4), o = elst.body + 8; i < n; i++, o += w ? 20 : 12) {
      const dur = w ? u64(v, o) : v.getUint32(o);
      const at = w ? (v.getInt32(o + 8) < 0 ? -1 : u64(v, o + 8)) : v.getInt32(o + 4);
      if (at >= 0) t.edits.push({ at, length: dur ? dur / movieScale * t.timescale : Infinity });
    }
  }
  return t;
}

function soundDescription(b, v, e, t) {
  const o = e.start, version = v.getUint16(o + 16);
  t.channels = v.getUint16(o + 24); t.bits = v.getUint16(o + 26); t.sampleRate = v.getUint32(o + 32) >>> 16;
  let kids = o + 36, flags = 0;
  if (version === 1) kids += 16;
  if (version === 2) {
    t.sampleRate = v.getFloat64(o + 40); t.channels = v.getUint32(o + 48);
    t.bits = v.getUint32(o + 56); flags = v.getUint32(o + 60); kids = o + 72;
  }
  const find = (type, s, end) => { for (const c of boxes(b, s, end)) { if (c.type === type) return c; if (CONTAINERS.has(c.type)) { const f = find(type, c.body, c.end); if (f) return f; } } };
  const pcm = { sowt: [16, true], twos: [16, false], in24: [24, false], in32: [32, false], fl32: [32, false, true], raw: null }[e.type];
  if (pcm) { t.codec = 'pcm'; t.bits = e.type === 'sowt' || e.type === 'twos' ? t.bits || 16 : pcm[0]; t.little = pcm[1]; t.float = !!pcm[2]; const en = find('enda', kids, e.end); if (en && v.getUint16(en.body)) t.little = true; }
  else if (e.type === 'lpcm') { t.codec = 'pcm'; t.float = !!(flags & 1); t.little = !(flags & 2); }
  else if (e.type === 'mp4a') {
    const esds = find('esds', kids, e.end);
    if (esds) aacConfig(b, esds, t);
  } else if (e.type === 'alac') {
    const c = find('alac', kids, e.end);
    if (c) t.config = b.slice(c.body + 4, c.end); else t.codec = 'alac?';
  } else if (e.type === 'Opus') {
    const c = find('dOps', kids, e.end);
    if (c) { // same fields as OpusHead, big-endian
      t.codec = 'opus'; t.sampleRate = 48000; t.channels = b[c.body + 1];
      t.head = opusHead(t.channels, v.getInt16(c.body + 8));
    }
  }
}

export function opusHead(channels, gain = 0) {
  const h = new Uint8Array(19), v = view(h);
  h.set(new TextEncoder().encode('OpusHead')); h[8] = 1; h[9] = channels;
  v.setUint32(12, 48000, true); v.setInt16(16, gain, true);
  return h;
}

function aacConfig(b, esds, t) {
  let o = esds.body + 4;
  const len = () => { let n = 0, c; do { c = b[o++]; n = n << 7 | c & 127; } while (c & 128); return n; };
  if (b[o++] !== 3) return; len(); o += 2;
  const f = b[o++]; if (f & 128) o += 2; if (f & 64) o += b[o] + 1; if (f & 32) o += 2;
  if (b[o++] !== 4) return; len();
  const oti = b[o]; o += 13;
  if (oti !== 0x40 && oti !== 0x67) { t.codec = 'mp4a.' + oti.toString(16); return; }
  if (b[o++] !== 5) return;
  const n = len(), asc = b.slice(o, o + n);
  let bit = 0;
  const get = k => { let x = 0; while (k--) { x = x << 1 | (asc[bit >> 3] >> (7 - (bit & 7)) & 1); bit++; } return x; };
  const aot = () => { const a = get(5); return a === 31 ? 32 + get(6) : a; };
  const freq = () => { const i = get(4); return i === 15 ? [get(24), -1] : [AAC_RATES[i], i]; };
  let type = aot(), [rate, index] = freq();
  const channels = get(4);
  t.outRate = rate; t.sbr = type === 5 || type === 29;
  if (t.sbr) { t.outRate = freq()[0]; type = aot(); }
  const short = type === 2 && get(1); // 960-sample frames, not expressible in ADTS
  t.config = asc; t.objectType = type; t.channels = channels || t.channels; t.sampleRate = rate;
  t.rateIndex = index < 0 ? AAC_RATES.indexOf(rate) : index;
  // ADTS can only carry Main/LC/SSR/LTP with a standard rate and channel layout.
  if (type === 2 && !short && channels > 0 && channels <= 7 && t.rateIndex >= 0) { t.codec = 'aac'; t.channelConfig = channels; }
  else t.codec = 'mp4a.40.' + type;
}

async function readFragments(rd, mb, moov, moofs, t) {
  if (!t.offsets) return;
  const mv = view(mb), trex = all(mb, child(mb, moov, 'mvex') || moov, 'trex').find(x => mv.getUint32(x.body + 4) === t.id);
  const defDur = trex ? mv.getUint32(trex.body + 12) : 0, defSize = trex ? mv.getUint32(trex.body + 16) : 0;
  const tally = new Map();
  for (const [at, size] of moofs) {
    const b = await rd.bytes(at, size), v = view(b), moof = boxes(b).next().value;
    let prevEnd = at;
    for (const traf of all(b, moof, 'traf')) {
      const h = child(b, traf, 'tfhd').body, f = v.getUint32(h) & 0xffffff;
      let o = h + 8, base = f & 0x20000 ? at : prevEnd, dur = defDur, sz = defSize;
      if (f & 1) { base = u64(v, o); o += 8; }
      if (f & 2) o += 4;
      if (f & 8) { dur = v.getUint32(o); o += 4; }
      if (f & 16) sz = v.getUint32(o);
      const mine = v.getUint32(h + 4) === t.id;
      let pos = base;
      for (const run of all(b, traf, 'trun')) {
        const g = v.getUint32(run.body) & 0xffffff, n = v.getUint32(run.body + 4);
        let p = run.body + 8;
        if (g & 1) { pos = base + v.getInt32(p); p += 4; }
        if (g & 4) p += 4;
        for (let i = 0; i < n; i++) {
          let d = dur, z = sz;
          if (g & 0x100) { d = v.getUint32(p); p += 4; }
          if (g & 0x200) { z = v.getUint32(p); p += 4; }
          if (g & 0x400) p += 4;
          if (g & 0x800) p += 4;
          if (mine) { t.offsets.push(pos); t.sizes.push(z); t.mediaDuration += d; tally.set(d, (tally.get(d) || 0) + 1); }
          pos += z;
        }
      }
      prevEnd = pos;
    }
  }
  if (!t.delta) t.delta = [...tally].sort((x, y) => y[1] - x[1])[0]?.[0];
}

// Wrap raw AAC packets as ADTS, which every browser's decodeAudioData accepts without an index.
export function adts(t, data, starts) {
  const n = starts.length - 1, out = new Uint8Array(data.length + 7 * n);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const len = starts[i + 1] - starts[i] + 7, c = t.channelConfig;
    out[w] = 0xff; out[w + 1] = 0xf1; // MPEG-4, no CRC
    out[w + 2] = (t.objectType - 1) << 6 | t.rateIndex << 2 | c >> 2;
    out[w + 3] = (c & 3) << 6 | len >> 11; out[w + 4] = len >> 3 & 255;
    out[w + 5] = (len & 7) << 5 | 31; out[w + 6] = 0xfc;
    out.set(data.subarray(starts[i], starts[i + 1]), w + 7);
    w += len;
  }
  return out;
}
