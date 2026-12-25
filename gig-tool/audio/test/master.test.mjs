// node master.test.mjs GIG_DIR [gig.wav] : levels an album and has ffmpeg measure every song, WAV and MP3.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { openRecording } from '../decode.js';
import { runAlbum, packAlbum } from '../album.js';
import { blob } from './lib.mjs';
const dir = process.argv[2], src = process.argv[3] || 'gig.wav', out = `${dir}/out-${src}`; mkdirSync(out, { recursive: true });
const applause = process.argv.includes('--applause');
const rec = await openRecording(await blob(`${dir}/${src}`)), songs = JSON.parse(readFileSync(`${dir}/songs.json`));
const t0 = Date.now();
const album = await runAlbum(rec, songs, { artist: 'rad.typo', album: 'live test', year: 2026 }, { applause });
const took = (Date.now() - t0) / 1000;
let bad = 0;
export const measure = f => { const e = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString(), s = e.slice(e.lastIndexOf('Summary:')); return { I: +s.match(/I:\s+(\S+) LUFS/)[1], LRA: +s.match(/LRA:\s+(\S+) LU/)[1], TP: +s.match(/Peak:\s+(\S+) dBFS/)[1] }; };
console.log('eq', album.eq.map(b => `${b.hz}:${b.gainDb}`).join(' '));
for (const t of album.tracks) {
  const r = {};
  for (const x of ['wav', 'mp3']) { const f = `${out}/${t.n}.${x}`; writeFileSync(f, Buffer.from(await t[x].arrayBuffer())); r[x] = measure(f); if (!applause && Math.abs(r[x].I + 14) > 0.5 || r[x].TP > -1) bad++; }
  console.log(t.n, t.title.padEnd(14), `src ${t.sourceLufs} makeup ${t.makeupDb} ride ${t.rideDb} limit max ${t.limiting.maxDb} p95 ${t.limiting.p95Db} share ${t.limiting.share} | ours ${t.lufs} / ${t.truePeakDb} | wav ${r.wav.I} ${r.wav.TP} LRA ${r.wav.LRA} | mp3 ${r.mp3.I} ${r.mp3.TP} | clip ${t.clipping.verdict} ${t.clipping.events}`, t.notes.join(' '));
}
const zip = await packAlbum(album, { sourceName: src, startedAt: new Date('2026-05-02T20:04:10Z'), venue: 'sandinos', date: '2 may 2026' });
writeFileSync(`${out}/album.zip`, Buffer.from(await zip.arrayBuffer()));
console.log(execFileSync('unzip', ['-t', `${out}/album.zip`]).toString().trim().split('\n').pop());
const z = f => execFileSync('unzip', ['-p', `${out}/album.zip`, `*${f}`]).toString();
if (src === 'gig.wav') console.log(z('set list.txt') + z('full recording.cue').split('\r\n').slice(0, 9).join('\n') + '\n' + execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags', '-of', 'compact', `${out}/6.mp3`]));
console.log(`${bad ? 'FAIL ' + bad : 'ok'}: ${(rec.duration / took).toFixed(1)}x realtime, one thread`);
process.exit(bad ? 1 : 0);
