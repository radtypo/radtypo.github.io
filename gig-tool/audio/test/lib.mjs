import { spawn, execFileSync } from 'node:child_process';
import { openAsBlob, readFileSync } from 'node:fs';
export const blob = f => openAsBlob(f);
// Stand-in for the browser's decoder: ffmpeg, raw stream in, no gapless trimming.
export async function ffDecode(bytes, rate) {
  const head = String.fromCharCode(...bytes.subarray(0, 4)), f = head === 'OggS' ? ['-f', 'ogg', ...(Buffer.from(bytes.buffer, bytes.byteOffset, 200).includes('OpusHead') ? ['-c:a', 'libopus'] : [])] : head === 'fLaC' ? [] : bytes[1] === 0xf1 ? ['-f', 'aac'] : ['-f', 'mp3'];
  const p = spawn('ffmpeg', ['-v', 'error', '-threads', '1', ...f, '-i', 'pipe:0', '-ar', String(rate), '-f', 'wav', '-c:a', 'pcm_f32le', 'pipe:1']);
  const out = []; let e = ''; p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { e += d; }); p.stdin.on('error', () => {}); p.stdin.end(bytes);
  await new Promise(r => p.on('close', r));
  const b = Buffer.concat(out); if (b.length < 100) throw new Error('ffmpeg: ' + e);
  const ch = b.readUInt16LE(22), at = b.indexOf('data') + 8, n = Math.floor((b.length - at) / 4 / ch);
  return Array.from({ length: ch }, (_, c) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readFloatLE(at + (i * ch + c) * 4); return x; });
}
export const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels,sample_rate', '-of', 'json', f])).streams[0];
export const f32 = f => { const b = readFileSync(f); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
// Best offset in +-max samples and the error there, in dB below the signal.
export function compare(x, ref, ch, c, start, max = 1500) {
  const n = x.length; let best = [Infinity, 0], sig = 0;
  const e = (d, step) => { let s = 0; for (let i = max; i < n - max; i += step) { const r = ref[(start + i + d) * ch + c] ?? 0; s += (x[i] - r) ** 2; } return s * step; };
  for (let i = max; i < n - max; i++) sig += x[i] ** 2;
  if (e(0, 1) < sig * 1e-4) best = [e(0, 1), 0];
  else for (let d = -max; d <= max; d++) { const s = e(d, 5); if (s < best[0]) best = [s, d]; }
  return { offset: best[1], db: 10 * Math.log10((e(best[1], 1) + 1e-20) / (sig + 1e-20)) };
}
