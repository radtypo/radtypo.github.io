// One recording + a list of songs -> levelled tracks, one at a time.
//
//   const album = await makeAlbum(rec, [{ title, start, end }], { artist, album, year }, opts);
//   const zip = await packAlbum(album);            // Blob
//
// makeAlbum decodes on the page and does the sound work in a worker, so the page
// stays responsive. runAlbum is the same job without a worker (tests, fallback).
import { Resampler } from './resample.js';
import { SongMeasure, SongRender, planGain, ToneMeter, designEq, LoudnessMeter, ClipDetector, HOP } from './master.js';
import { WavWriter, Mp3Writer, Quantiser, ZipWriter, cueSheet, setListText, safeName, openSink, retagMp3, retagWav } from './export.js';
import { newShelf, clearTemp } from './shelf.js';

export const DEFAULTS = {
  target: -14, ceilingDb: -1.6,        // -1 dBTP with room for the MP3 encoder's own overshoot
  tone: 0.5,                           // 0 = no tonal correction
  applause: false, applauseMax: 10,    // seconds of the gap after a song to keep
  padStart: 0.3, padEnd: 1.2, fadeIn: 0.05, fadeOut: 1,
  mp3: true, wav: true, kbps: 256,       // below 256 LAME turns the level down 0.3 to 0.5 dB
};
const RATE = 44100, BLOCK = 20; // seconds read at a time

const halt = signal => { if (signal?.aborted) throw signal.reason || new DOMException('Stopped', 'AbortError'); };

function check(src, songs, o) {
  if (!songs.length) throw new Error('There are no songs to cut.');
  songs = songs.map((s, i) => ({ title: s.title, n: i + 1, start: Math.max(0, s.start), end: Math.min(src.duration, s.end) }));
  for (const s of songs) if (!(s.end - s.start >= 1)) throw new Error(`"${s.title || s.n}" is shorter than a second or outside the recording.`);
  return songs.map((s, i) => ({ ...s, cut: region(s, songs[i - 1], songs[i + 1], src.duration, o) }));
}

/** One tonal setting for the whole gig, from excerpts spread through every song. */
export async function measureTone(src, songs, opts = {}, onProgress, signal) {
  const o = { ...DEFAULTS, ...opts }, tone = new ToneMeter(src.sampleRate);
  if (o.tone) for (const [i, s] of songs.entries()) {
    const len = s.end - s.start, k = Math.max(1, Math.min(4, Math.round(len / 40))), take = Math.min(8, len / k);
    for (let j = 0; j < k; j++) { halt(signal); const a = s.start + (j + 0.5) * len / k - take / 2; tone.push((await src.read(a, a + take)).slice(0, 2)); }
    onProgress?.((i + 1) / songs.length);
  }
  return designEq(o.tone ? tone.levels() : null, RATE, { strength: o.tone });
}

/** src: { duration, sampleRate, channels, read(startSec, endSec) } */
export async function runAlbum(src, songs, meta = {}, opts = {}, onProgress = () => {}, signal, onTrack) {
  const list = check(src, songs, { ...DEFAULTS, ...opts }), work = list.reduce((n, s) => n + s.cut.to - s.cut.from, 0);
  const eq = await measureTone(src, list, opts, f => onProgress({ stage: 'tone', done: 0.1 * f }), signal);
  const tracks = [];
  let before = 0;
  for (const s of list) {
    const len = s.cut.to - s.cut.from;
    const t = await renderSong(src, s, list.length, eq, meta, opts, f => onProgress({ stage: 'song', song: s.n, title: s.title, done: 0.1 + 0.9 * (before + f * len) / work }), signal);
    before += len; tracks.push(t); onTrack?.(t);
  }
  onProgress({ stage: 'done', done: 1 });
  return { meta, tracks, eq: eq.bands, release() {} };
}

/** One song: measure, plan the gain, render, check, encode. */
export async function renderSong(src, s, count, eq, meta, opts, report, signal) {
  const o = { ...DEFAULTS, ...opts }, ch = Math.min(2, src.channels), c = s.cut, i = s.n - 1;
  const total = Math.round((c.to - c.from) * RATE);
  const pass = async (sink, before, base, share) => {
    const rs = Array.from({ length: ch }, () => new Resampler(src.sampleRate, RATE, 0.9, 1.1));
    let left = total;
    const give = async x => { const n = Math.min(left, x[0].length); if (n) { left -= n; await sink(x.map(v => v.subarray(0, n))); } };
    for (let a = c.from; a < c.to; a += BLOCK) {
      halt(signal);
      const x = (await src.read(a, Math.min(c.to, a + BLOCK))).slice(0, ch);
      before?.(x);
      await give(x.map((v, k) => rs[k].push(v)));
      report(base + share * Math.min(1, (a + BLOCK - c.from) / (c.to - c.from)));
    }
    await give(rs.map(r => r.flush()));
    if (left > 0) await give(rs.map(() => new Float32Array(left)));
  };
  const clip = new ClipDetector(src.sampleRate), m = new SongMeasure(RATE, ch, eq.filters);
  await pass(x => m.push(x), x => clip.push(x), 0, 0.35);
  const map = m.finish();
  const hop = t => Math.round((t - c.from) * RATE / HOP), side = 10 * Math.log10(ch === 1 ? 2 : 1); // mono goes out on both sides
  const plan = extra => planGain(map, { target: o.target - side, ceilingDb: o.ceilingDb, songFrom: hop(s.start), songTo: hop(s.end), correctionDb: extra });
  let p = plan(0), out;
  for (let attempt = 0; attempt < 2; attempt++) {
    const name = o.name || s.n, sinks = { wav: o.wav && await openSink(o.temp, `${name}.wav`), mp3: o.mp3 && await openSink(o.temp, `${name}.mp3`) };
    const render = new SongRender(ch, eq.filters, p.gain, total, Math.round(c.fadeIn * RATE), Math.round(c.fadeOut * RATE));
    const all = new LoudnessMeter(RATE, 2), q = new Quantiser(), wav = o.wav && new WavWriter(2, RATE, sinks.wav), mp3 = o.mp3 && new Mp3Writer(2, RATE, o.kbps, sinks.mp3);
    await pass(x => { let y = render.push(x); if (y.length === 1) y = [y[0], y[0]]; all.push(y); const z = q.run(y); if (wav) wav.push(z); if (mp3) mp3.push(z); }, null, 0.35, 0.65);
    const e = all.energies, a = Math.floor((s.start - c.from) * 10), b = Math.ceil((s.end - c.from) * 10);
    out = { wav, mp3, truePeak: all.truePeakDb(), lufs: gated(e.slice(a, b)), fileLufs: all.integrated() };
    const miss = o.target - out.lufs;
    if (Math.abs(miss) < 0.25 || p.capped || p.silent || attempt) break;
    p = plan(miss);
    wav && sinks.wav.cancel(); mp3 && sinks.mp3.cancel();
  }
  const tags = tagsFor(s, count, meta);
  const t = {
    n: i + 1, title: tags.title, start: s.start, end: s.end, duration: total / RATE,
    lufs: +out.lufs.toFixed(2), fileLufs: +out.fileLufs.toFixed(2), truePeakDb: +out.truePeak.toFixed(2),
    sourceLufs: p.silent ? null : +(p.sourceLufs + side).toFixed(1), makeupDb: +p.makeupDb.toFixed(1), rideDb: p.rideDb, limiting: p.limiting,
    clipping: clip.report(), notes: [],
  };
  t.clipping.times = t.clipping.times.map(x => +(x + c.from).toFixed(1));
  if (p.silent) t.notes.push('This song is silent in the recording.');
  if (p.capped) t.notes.push(`Left at ${t.lufs} LUFS: going louder would have squashed it.`);
  if (t.clipping.verdict === 'some' || t.clipping.verdict === 'heavy') t.notes.push(`The phone distorted here (${t.clipping.events} clipped moments). Levelling can't undo that.`);
  if (out.wav) t.wav = await out.wav.finish(tags);
  if (out.mp3) { t.mp3 = await out.mp3.finish(tags, meta.cover); if (out.mp3.kept) t.kept = out.mp3.kept; }
  return t;
}
const tagsFor = (s, count, meta) => ({ title: s.title || `track ${s.n}`, artist: meta.artist, album: meta.album, year: meta.year, track: s.n, total: count });
const gated = e => { const m = new LoudnessMeter(RATE, 1); m.energies = e; return m.integrated(); };

// Where to cut: a little air round the song, never into its neighbour; songs that run together get no fade.
function region(s, prev, next, duration, o) {
  const before = s.start - (prev ? prev.end : 0), after = (next ? next.start : duration) - s.end;
  const lead = Math.max(0, Math.min(o.padStart, prev ? before / 2 : before));
  const trail = Math.max(0, Math.min(o.applause ? o.applauseMax : o.padEnd, next ? after - Math.min(o.padStart, after / 2) : after));
  return { from: s.start - lead, to: s.end + trail, fadeIn: prev && before < 0.05 ? 0.002 : o.fadeIn, fadeOut: next && after < 0.05 ? 0.002 : Math.max(0.01, Math.min(o.applause && trail > 3 ? 2 : o.fadeOut, trail + 0.1)) };
}

const keyFor = (s, all) => JSON.stringify([s.start, s.end, s.cut, all]);
/** How many of these songs are on the shelf already. */
export function made(src, songs, opts, shelf) {
  const all = { ...DEFAULTS, ...opts };
  return songs.length && check(src, songs, all).filter(s => shelf.songs.has(keyFor(s, all))).length;
}

/**
 * In a page: decoding happens here, the sound work in a few copies of worker.js,
 * a song each. signal stops it; onTrack gets each finished song (in any order).
 * Without workers it runs on the page. shelf (shelf.js) keeps what is finished between runs on one
 * recording: after a stop, a failure or a correction only the songs whose cut has changed are made,
 * and new names cost nothing. The caller releases it once the files have been saved.
 */
export async function makeAlbum(rec, songs, meta = {}, { onProgress = () => {}, onTrack, signal, workers, shelf, ...opts } = {}) {
  const all = { ...DEFAULTS, ...opts }, list = check(rec, songs, all), mine = !shelf; shelf ||= newShelf();
  const key = s => keyFor(s, all), todo = list.filter(s => !shelf.songs.has(key(s)));
  const work = todo.reduce((n, s) => n + s.cut.to - s.cut.from, 0), tracks = [], finished = t => { tracks[t.n - 1] = t; onTrack?.(t); };
  const cores = globalThis.navigator?.hardwareConcurrency || 2;
  const n = Math.min(todo.length, workers ?? Math.max(1, Math.min(4, cores - 1)));
  const pool = [], quit = () => pool.forEach(w => w.stop(signal.reason)), cached = rec.cachePieces;
  let album;
  try {
    await clearTemp();
    for (const s of list) if (!todo.includes(s)) finished(await rename(shelf.songs.get(key(s)), s, list.length, meta));
    if (todo.length) {
      try { for (let k = 0; k < n; k++) pool.push(await start(rec)); }
      catch { pool.splice(0).forEach(w => w.stop()); pool.push(onPage(rec, signal)); }
      rec.cachePieces = Math.max(cached || 2, n + 1); // each worker is somewhere else in the recording
      signal?.addEventListener('abort', quit, { once: true });
      halt(signal);
      shelf.eq ||= await pool[0].run({ tone: list, opts }, f => onProgress({ stage: 'tone', done: 0.1 * f }));
      const part = new Float64Array(list.length);
      // Longest first keeps the workers busy to the end.
      const queue = [...todo].sort((a, b) => (b.cut.to - b.cut.from) - (a.cut.to - a.cut.from));
      await Promise.all(pool.map(async w => {
        for (let s; (s = queue.shift());) {
          const t = await w.run({ song: s, count: list.length, eq: shelf.eq, meta, opts: { ...opts, temp: shelf.temp, name: `${++shelf.files}` } }, f => {
            part[s.n - 1] = f * (s.cut.to - s.cut.from);
            onProgress({ stage: 'song', song: s.n, title: s.title, done: 0.1 + 0.9 * part.reduce((x, y) => x + y) / work });
          });
          shelf.add(key(s), t); finished(t);
        }
      }));
    }
    onProgress({ stage: 'done', done: 1 });
    // The songs live in the browser's private storage: call release() when they've been saved.
    return (album = { meta, tracks, eq: shelf.eq.bands, release: () => shelf.release() });
  } finally {
    signal?.removeEventListener('abort', quit);
    pool.forEach(w => w.stop()); rec.cachePieces = cached;
    if (!album && mine) shelf.release();
  }
}

// A song already made, under its new name, number and album.
async function rename(t, s, count, meta) {
  const tags = tagsFor(s, count, meta), out = { ...t, n: s.n, title: tags.title };
  if (t.mp3) out.mp3 = await retagMp3(t.mp3, tags, meta.cover);
  if (t.wav) out.wav = await retagWav(t.wav, tags);
  return out;
}

const onPage = (rec, signal) => ({
  run: (task, progress) => task.tone ? measureTone(rec, task.tone, task.opts, progress, signal) : renderSong(rec, task.song, task.count, task.eq, task.meta, task.opts, progress, signal),
  stop() {},
});

async function start(rec) {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let job, ready;
  const up = new Promise((resolve, reject) => { ready = resolve; w.onerror = e => { const x = new Error(e.message || 'The worker could not start'); reject(x); job?.reject(x); }; });
  w.onmessage = async ({ data: d }) => {
    if (d.ready) ready();
    else if (d.read) {
      try { const x = await rec.read(...d.read); w.postMessage({ id: d.id, pcm: x }, x.map(c => c.buffer)); }
      catch (e) { job?.reject(e); }
    } else if (d.progress !== undefined) job?.progress(d.progress);
    else if (d.error) job?.reject(new Error(d.error));
    else job?.resolve(d.result);
  };
  try { await up; } catch (e) { w.terminate(); throw e; }
  const src = { duration: rec.duration, sampleRate: rec.sampleRate, channels: rec.channels };
  return {
    run: (task, progress) => new Promise((resolve, reject) => { job = { resolve, reject, progress }; w.postMessage({ src, task }); }),
    stop: why => { w.terminate(); job?.reject(why || new Error('Stopped')); },
  };
}

/** formats: any of 'mp3', 'wav'. Returns a ZIP Blob: songs, CUE sheet, set list. */
export async function packAlbum(album, { formats = ['mp3', 'wav'], sourceName, startedAt, venue, date, extra = {}, onProgress } = {}) {
  const { meta, tracks } = album, zip = new ZipWriter(), pad = Math.max(2, String(tracks.length).length);
  const folder = safeName([meta.artist, meta.album].filter(Boolean).join(' - '), 'live album'), name = (t, x) => `${String(t.n).padStart(pad, '0')} ${safeName(t.title)}.${x}`;
  const jobs = formats.flatMap(x => tracks.filter(t => t[x]).map(t => [t, x]));
  for (const [i, [t, x]] of jobs.entries()) await zip.add(`${folder}/${formats.length > 1 ? x + '/' : ''}${name(t, x)}`, t[x], p => onProgress?.((i + p) / jobs.length));
  for (const x of formats) if (tracks.some(t => t[x])) await zip.add(`${folder}/${formats.length > 1 ? x + '/' : ''}album.cue`, cueSheet({ ...meta, tracks: tracks.map(t => ({ title: t.title, file: name(t, x) })) }));
  if (sourceName) await zip.add(`${folder}/full recording.cue`, cueSheet({ ...meta, file: sourceName, tracks }));
  await zip.add(`${folder}/set list.txt`, setListText({ ...meta, venue, date, startedAt, tracks }));
  for (const [k, v] of Object.entries(extra)) await zip.add(`${folder}/${k}`, v);
  return zip.finish();
}
