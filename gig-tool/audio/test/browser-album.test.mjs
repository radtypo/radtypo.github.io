// node browser-album.test.mjs RECORDING SONGS.json OUT_DIR [--applause] [--analysis] [--workers=N] [--kbps=N] [--mp3-only|--wav-only]
// The whole job in a real browser through the page's own code; ffmpeg measures the results. Reports time and memory.
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { open, memory } from './browser.mjs';
const [file, songsFile, out, ...flags] = process.argv.slice(2), songs = JSON.parse(readFileSync(songsFile)), arg = (k, d) => +(flags.find(f => f.startsWith(`--${k}=`)) || `=${d}`).split('=')[1];
mkdirSync(out, { recursive: true });
const b = await open(), start = memory(); let peak = 0; const trace = [];
const timer = setInterval(() => { const m = memory(); trace.push(Math.round(m)); if (m > peak) peak = m; }, 2000);
await b.page.setInputFiles('#file', file);
const o = { workers: arg('workers', 2), kbps: arg('kbps', 256), applause: flags.includes('--applause'), wav: !flags.includes('--mp3-only'), mp3: !flags.includes('--wav-only') };
const r = await b.page.evaluate(async ({ songs, o, analysis }) => {
  const t0 = performance.now(), rec = await openRecording(document.getElementById('file').files[0]), t = { open: performance.now() - t0 };
  if (analysis) { let n = 0; await rec.stream(11025, x => { n += x.length; }); t.stream = performance.now() - t0; t.samples = n; }
  // How long the page is ever blocked
  let last = performance.now(), jank = 0; const tick = setInterval(() => { const x = performance.now(); jank = Math.max(jank, x - last - 50); last = x; }, 50);
  const t1 = performance.now();
  window.album = await makeAlbum(rec, songs, { artist: 'rad.typo', album: 'live test', year: 2026 }, o);
  t.album = performance.now() - t1; t.jank = jank; clearInterval(tick);
  const t2 = performance.now(); window.zip = await packAlbum(album, { sourceName: 'gig.m4a' }); t.zip = performance.now() - t2;
  return { t, duration: rec.duration, eq: album.eq, zip: zip.size, tracks: album.tracks.map(({ wav, mp3, ...x }) => ({ ...x, wav: wav?.size, mp3: mp3?.size })) };
}, { songs, o, analysis: flags.includes('--analysis') });
clearInterval(timer);
const s = x => (x / 1000).toFixed(1) + ' s', sum = r.tracks.reduce((a, t) => a + t.duration, 0);
console.log(`${(statSync(file).size / 1e6).toFixed(0)} MB, ${(r.duration / 60).toFixed(1)} min recording; open ${s(r.t.open)}${r.t.stream ? `, whole-gig 11 kHz mono stream ${s(r.t.stream - r.t.open)}` : ''}; album of ${(sum / 60).toFixed(1)} min in ${s(r.t.album)} (${(sum / r.t.album * 1000).toFixed(1)}x) with ${o.workers} workers; zip ${(r.zip / 1e6).toFixed(0)} MB ${s(r.t.zip)}`);
console.log(`memory (all browser processes): ${start.toFixed(0)} MB idle, ${peak.toFixed(0)} MB peak; page never blocked longer than ${r.t.jank.toFixed(0)} ms`);
console.log('trace MB', trace.filter((_, i) => i % Math.ceil(trace.length / 30) === 0).join(' '));
let bad = 0;
// Results come out through a download, as they would for a person.
const dl = b.page.waitForEvent('download'); await b.page.evaluate(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = 'album.zip'; a.click(); });
await (await dl).saveAs(`${out}/album.zip`);
const un = spawnSync('unzip', ['-qo', `${out}/album.zip`, '-d', out]); if (un.status) { bad++; console.log('FAIL zip', un.stderr.toString()); }
await b.close();
const list = spawnSync('find', [out, '-name', '*.mp3', '-o', '-name', '*.wav']).stdout.toString().trim().split('\n').sort(); let lo = 0, hi = -99, tp = -99;
for (const f of list) {
  const e = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-threads', '1', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString(), t = e.slice(e.lastIndexOf('Summary:')), I = +t.match(/I:\s+(\S+) LUFS/)[1], P = +t.match(/Peak:\s+(\S+) dBFS/)[1];
  lo = Math.min(lo, I); hi = Math.max(hi, I); tp = Math.max(tp, P);
  if (P > -1 || (!o.applause && Math.abs(I + 14) > 0.5)) { bad++; console.log('FAIL', f, I, P); }
}
console.log(`${bad ? 'FAIL' : 'ok'}: ${list.length} files, ${lo} to ${hi} LUFS, highest true peak ${tp} dBTP; limiting up to ${Math.max(...r.tracks.map(t => t.limiting.maxDb))} dB; clipping ${r.tracks.map(t => t.clipping.verdict).join(' ')}`);
process.exit(bad ? 1 : 0);
