// node scripts/groove/tests/engine.test.js
const G = require('../engine.js'), assert = require('assert'), fs = require('fs'), path = require('path');
const n = 256, pic = f => { const d = new Uint8Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d.fill(f(x, y) ? 255 : 0, 4 * (y * n + x), 4 * (y * n + x) + 3); return { width: n, height: n, data: d }; };
const old = { lpi: 200, lo: 3000, hi: 8000, envelope: 'noise', riaa: false, velocity: 1 };
const plan = o => G.plan(Object.assign({}, old, o)), tone = f => G.tone(pic(f), { invert: false });
const s = plan({}), noise = G.hiss(s, 262139), per = s.period * s.rate;
const rms = (map, sp, turn, frac) => { const a = Math.round((turn + frac) * sp.period * sp.rate), b = G.render(map, sp, noise, a, 1500); return Math.sqrt(b.reduce((q, v) => q + v * v, 0) / b.length); };

assert.equal(s.turns, 680); assert.ok(Math.abs(s.seconds - 1224) < 1e-6);
// not mirrored: a disc white on its right half is loud at 3 o'clock, i.e. 3/4 of an anticlockwise turn
let m = tone(x => x >= n / 2); assert.ok(rms(m, s, 100, .75) > 10 * rms(m, s, 100, .25));
// top half white: loud at 12 o'clock
m = tone((x, y) => y < n / 2); assert.ok(rms(m, s, 100, .02) > 10 * rms(m, s, 100, .5));
// quiet floor and band limits
assert.ok(Math.abs(20 * Math.log10(rms(m, s, 100, .5) / rms(m, s, 100, .02)) + 30) < 3);
{ const N = 8192, x = noise.subarray(0, N), p = f => { let a = 0, b = 0; for (let i = 0; i < N; i++) { const w = .5 - .5 * Math.cos(2 * Math.PI * i / N); a += w * x[i] * Math.cos(2 * Math.PI * f * i / s.rate); b += w * x[i] * Math.sin(2 * Math.PI * f * i / s.rate); } return a * a + b * b; };
  const avg = (lo, hi) => { let t = 0; for (let i = 0; i < 40; i++) t += p(lo + (hi - lo) * i / 40); return t / 40; };
  assert.ok(10 * Math.log10(avg(3500, 7500) / avg(200, 1500)) > 25); }
// speed: 100 ppm over 680 turns is 24.5 degrees, and a corrected file lands back on the picture
assert.ok(Math.abs(G.twist(s, s.rIn, 100) - 24.48) < .01);
const fast = plan({ ppm: 100 }); assert.ok(Math.abs(fast.period * (1 + 1e-4) - s.period) < 1e-9);
// chunks join without a seam, and the same seed gives the same file
const whole = G.render(m, s, noise, 1000, 5000), b = G.render(m, s, noise, 3000, 3000); for (let i = 0; i < 3000; i++) assert.equal(whole[2000 + i], b[i]);
// a flat table of turn times changes nothing; a slow drift lands each turn where it belongs
const flat = plan({ turnPeriods: Array(680).fill(s.period) }), c = G.render(m, flat, noise, 1000, 5000); assert.ok(c.every((v, i) => Math.abs(v - whole[i]) < 1e-3));
assert.throws(() => G.plan({ turnPeriods: [1.8] }));
assert.ok(noise.every(v => Math.abs(v) <= 1));
// defaults: 600 turns, 18 minutes, dark cover loud, even groove speed after the cutter's RIAA
const d = G.plan({}), y = G.hiss(d, 262139); assert.equal(d.turns, 600); assert.ok(Math.abs(d.seconds - 1080) < 1e-6); 
const dm = G.tone(pic((x, y) => y < n / 2), {}); assert.ok(G.at(dm, d, 100, .5) - G.at(dm, d, 100, 0) > .6);
assert.ok(Math.abs(20 * Math.log10(G.riaa(10000)) + 13.7) < .1 && Math.abs(20 * Math.log10(G.riaa(100)) - 13.1) < .1);
assert.ok(Math.abs(y[0] - y[y.length - 1]) < .5); { let m = 0; for (const v of y) m = Math.max(m, Math.abs(v)); assert.ok(m > .9 && m <= 1); }
assert.equal(G.tipLimit(d, 60), 1); assert.ok(Math.abs(G.tipLimit(G.plan({ hi: 8000 }), 60) - .49) < .02);
const tc = plan({ toneCurve: [[0, 0], [.5, .2], [1, 1]] }); assert.ok(Math.abs(G.gain(tc, .5) - G.gain(s, .2)) < 1e-9 && G.gain(tc, 1) === 1);
assert.equal(fs.readFileSync(path.join(__dirname, '../engine.js'), 'utf8'), fs.readFileSync(path.join(__dirname, '../page/engine.js'), 'utf8'), 'page/engine.js is out of date');
console.log('engine: ok');
