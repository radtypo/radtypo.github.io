// Fake gigs, for finding bugs only: alternative versions of the songs played one after another
// through a "phone in a loud room", with talking, applause, segues, tempo drift and strangers.
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { WORK, manifest } from './lib.mjs';
const SR = 22050, dir = path.join(WORK, 'sim'); fs.mkdirSync(dir, { recursive: true });
const rng = s => () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const dec = (f, af) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-af', af, '-ac', '1', '-ar', SR + '', '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 - 1 }); if (r.status) throw Error(r.stderr + ''); return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.length & ~3))); };
for (const seed of (process.argv[2] || '1,2,3,4').split(',').map(Number)) {
  const R = rng(seed * 7919), M = manifest().filter(m => !['release', 'mix', 'master'].includes(m.kind) || (seed % 2 && m.kind === 'mix'));
  const songs = [...new Set(M.map(m => m.song))].sort(() => R() - 0.5), N = 9, unknown = new Set(songs.slice(0, 2));
  const order = songs.slice(0, N).sort(() => R() - 0.5), parts = [], truth = []; let t = 0;
  const crowd = (len, clap) => { const n = Math.round(len * SR), o = new Float32Array(n); let a = 0, b = 0, g = 0.5, tg = 0.5; for (let i = 0; i < n; i++) { if (i % 3000 === 0) tg = R(); g += (tg - g) * 3e-4; const w = R() * 2 - 1; a += 0.12 * (w - a); b += 0.02 * (a - b); o[i] = (a - b) * 0.25 * g; } if (clap) for (let k = 0; k < len * 60; k++) { const p = (R() ** 1.7 * n) | 0, d = 60 + R() * 200, v = 0.3 * R(); for (let i = 0; i < d * 4 && p + i < n; i++) o[p + i] += (R() * 2 - 1) * v * Math.exp(-i / d); } return o; };
  parts.push(crowd(20 + R() * 40)); t += parts[0].length / SR;
  for (const s of order) {
    const c = M.filter(m => m.song === s), m = c[(R() * c.length) | 0], tempo = 0.95 + R() * 0.1, x = dec(m.path, `atempo=${tempo.toFixed(3)}`);
    let e = 0; for (const v of x) e += v * v; const g = 0.2 / Math.sqrt(e / x.length); let a = 0; while (Math.abs(x[a] * g) < 0.02) a++;
    const y = x.subarray(a).map(v => v * g); truth.push({ slug: s, start: t, end: t + y.length / SR, has_ref: !unknown.has(s), version: m.file }); parts.push(y); t += y.length / SR;
    const seg = R() < 0.25; const q = crowd(seg ? 0.3 : 4 + R() * 25, !seg); parts.push(q); t += q.length / SR;
  }
  const all = new Float32Array(Math.ceil(t * SR) + 10); let p = 0; for (const q of parts) { all.set(q, p); p += q.length; }
  const bed = crowd(all.length / SR); let lp = 0; const dl = [1103, 1873, 2741, 3907, 5501].map(d => ({ d, b: new Float32Array(d), i: 0 }));
  for (let i = 0; i < all.length; i++) { let v = all[i] + bed[i] * 1.5, w = 0; for (const q of dl) { const z = q.b[q.i]; q.b[q.i] = v * 0.5 + z * 0.72; q.i = (q.i + 1) % q.d; w += z; } v = v * 0.7 + w * 0.22; lp += 0.05 * (v - lp); v = v + 2.0 * lp; all[i] = Math.tanh(v * 2.2) * 0.7; }
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', SR + '', '-ac', '1', '-i', '-', '-af', 'highpass=f=90,lowpass=f=9000', '-b:a', '64k', path.join(dir, `s${seed}.m4a`)], { input: Buffer.from(all.buffer) });
  fs.writeFileSync(path.join(dir, `s${seed}.json`), JSON.stringify({ songs: truth }, null, 1)); console.log(seed, (t / 60).toFixed(1) + ' min', truth.length);
}
