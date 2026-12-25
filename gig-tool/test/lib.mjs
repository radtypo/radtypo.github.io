import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { extract, RATE, SND } from '../ear/features.js';
export const WORK = process.env.GIG_WORK || '/tmp/claude-0/s/531744531437/scratchpad/gig';
export function decode(file, filter) {
  const a = ['-v', 'error', '-i', file, ...(filter ? ['-af', filter] : []), '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'];
  const r = spawnSync('ffmpeg', a, { maxBuffer: 2 ** 31 - 1 }); if (r.status) throw Error(r.stderr + '');
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.length & ~3)));
}
const ver = crypto.createHash('md5').update(fs.readFileSync(new URL('../ear/features.js', import.meta.url)).toString().split('// Smooth over')[0]).digest('hex').slice(0, 8);
export function features(file, filter) {
  const key = crypto.createHash('md5').update(file + (filter || '') + fs.statSync(file).size).digest('hex').slice(0, 12);
  const p = path.join(WORK, 'cache', ver, key);
  if (fs.existsSync(p + '.f')) { const h = JSON.parse(fs.readFileSync(p + '.j')); const b = fs.readFileSync(p + '.f'); const a = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); return { n: h.n, tune: h.tune, f: a.subarray(0, h.n * 24), level: a.subarray(h.n * 24, h.n * 25), sound: a.subarray(h.n * 25, h.n * (25 + SND)), beat: a.subarray(h.n * (25 + SND)) }; }
  const x = extract(decode(file, filter)); fs.mkdirSync(path.dirname(p), { recursive: true });
  const a = new Float32Array(x.n * (25 + SND) + x.beat.length); a.set(x.beat, x.n * (25 + SND)); a.set(x.f); a.set(x.level, x.f.length); a.set(x.sound, x.n * 25);
  fs.writeFileSync(p + '.f', Buffer.from(a.buffer)); fs.writeFileSync(p + '.j', JSON.stringify({ n: x.n, tune: x.tune })); return x;
}
export const manifest = () => JSON.parse(fs.readFileSync(path.join(WORK, 'manifest.json'))).map(m => ({ ...m, path: path.join(WORK, m.file) })).filter(m => fs.existsSync(m.path));
