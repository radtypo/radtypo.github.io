#!/usr/bin/env node
/* node scripts/groove/make_side.js cover.jpg out.wav [--lpi 200] [--ppm 0] [--style bold]
   [--invert false] [--mode vertical] [--lo 1000 --hi 3000] [--envelope noise] [--riaa false] [--curve curve.json]
   Needs ffmpeg to read the image. */
const { execFileSync } = require('child_process'), fs = require('fs'), G = require('./engine.js');
const [img, out, ...rest] = process.argv.slice(2), o = {};
for (let i = 0; i < rest.length; i += 2) { const v = rest[i + 1]; o[rest[i].replace(/^--/, '')] = isNaN(v) ? v : +v; }
if (o.curve) o.turnPeriods = (c => c.turnPeriods || c)(JSON.parse(fs.readFileSync(o.curve, 'utf8'))); // speed.py curve
if (o.settings) { const t = JSON.parse(fs.readFileSync(o.settings, 'utf8')); Object.assign(o, t.next || t); } // from read_test.py
const n = 1024, raw = execFileSync('ffmpeg', ['-v', 'error', '-i', img, '-vf', `scale=${n}:${n}:force_original_aspect_ratio=increase,crop=${n}:${n}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
if (o.riaa === 'false') o.riaa = false;
const ch = o.mode === 'vertical' ? 2 : 1; // vertical: left and right opposite, needs a stereo head
const s = G.plan(o), map = G.tone({ width: n, height: n, data: raw }, { style: o.style || 'fine', contrast: o.contrast || 1, invert: String(o.invert) !== 'false' });
const noise = G.hiss(s), fd = fs.openSync(out, 'w'); fs.writeSync(fd, G.wavHeader(s.samples, s.rate, ch));
for (let i = 0; i < s.samples; i += 1 << 20) { let p = G.pcm16(G.render(map, s, noise, i, Math.min(1 << 20, s.samples - i)));
  if (ch === 2) { const q = new Int16Array(p.length * 2); for (let k = 0; k < p.length; k++) { q[2 * k] = p[k]; q[2 * k + 1] = -p[k]; } p = q; }
  fs.writeSync(fd, Buffer.from(p.buffer, 0, p.byteLength)); }
fs.closeSync(fd); console.log(JSON.stringify({ turns: s.turns, minutes: +(s.seconds / 60).toFixed(2), samples: s.samples }));
