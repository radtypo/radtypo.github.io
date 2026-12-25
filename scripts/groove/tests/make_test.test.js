// node scripts/groove/tests/make_test.test.js
const M = require('../make_test.js'), G = require('../engine.js'), assert = require('assert');
const L = M.layout(), play = M.make(L, () => .5, .03), o = {}, at = (r, a) => Object.assign({}, play(r, a, o));
// nothing above 3 kHz louder than 5 cm/s, and nothing at all louder than 10
let top = 0, treble = 0; for (let r = 145.9; r > 59.7; r -= .07) for (let a = 0; a < 360; a += .21) { const p = at(r, a); top = Math.max(top, p.v); if (p.sig === 2) treble = Math.max(treble, p.v); }
assert.ok(top <= 10 && top > 9.9 && treble <= 5 && treble > 4.9);
// no two shapes overlap, and none sits on a spoke
for (const i of L.items) if (i.kind !== 'tone') { const c = Math.floor((i.a0 + i.a1) / 60); assert.ok(i.a0 >= c * 30 + (c === 0 ? 5.5 : 3) - 1e-9 && i.a1 <= c * 30 + 30 - (c === 11 ? 3 : 3) + 1e-9, i.kind); }
for (const a of L.items) for (const b of L.items) if (a !== b && a.kind !== 'tone' && b.kind !== 'tone') assert.ok(a.r1 <= b.r0 + 1e-9 || b.r1 <= a.r0 + 1e-9 || a.a1 <= b.a0 + 1e-9 || b.a1 <= a.a0 + 1e-9, a.kind + ' on ' + b.kind);
// the F reads upright with the rim at the top: its stem is on the left, which is the larger angle
const F = L.items.filter(i => i.kind === 'letter'); assert.ok(F[0].a1 >= F[1].a1 && F[0].r1 - F[0].r0 > 30 && F[1].r1 > F[2].r1);
// after the cutter's RIAA boost, each kind of hiss reaches the same groove speed
const s = G.plan({}), sig = M.signals(s), boost = (x, f0) => { const w = 2 * Math.PI * f0 / s.rate; let a = 0, b = 0; const N = 44100; for (let i = 0; i < N; i++) { a += x[i] * Math.cos(w * i); b += x[i] * Math.sin(w * i); } return Math.hypot(a, b) * 2 / N; };
assert.ok(Math.abs(boost(sig[3], 1000) - 1) < .01);
for (const [x, lo] of [[sig[0], 1000], [sig[2], 3000]]) { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); assert.ok(m <= G.riaa(lo) * 1.001 && m > G.riaa(lo) * .9); }
// noise through the real cutting curve, size AND phase (worked out from the analogue formula, not from riaaFilter): the peak stays at 1, not 1.3
function fft(re, im, inv) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let L = 2; L <= n; L *= 2) for (let k = 0; k < L / 2; k++) { const t = (inv ? 2 : -2) * Math.PI * k / L, c = Math.cos(t), z = Math.sin(t); for (let i = k; i < n; i += L) { const j = i + L / 2, x = re[j] * c - im[j] * z, y = re[j] * z + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; } } }
{ const n = 1 << 20, re = Float64Array.from({ length: n }, (_, i) => sig[1][i % sig[1].length]), im = new Float64Array(n), T = [3180e-6, 75e-6, 318e-6]; fft(re, im);
  const g = 1 / (Math.hypot(1, 2e3 * Math.PI * T[0]) * Math.hypot(1, 2e3 * Math.PI * T[1]) / Math.hypot(1, 2e3 * Math.PI * T[2]));
  for (let i = 0; i < n; i++) { const w = 2 * Math.PI * (i <= n / 2 ? i : i - n) * s.rate / n, mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], d = 1 + (w * T[2]) ** 2, H = mul(mul([1, w * T[0]], [1, w * T[1]]), [g / d, -g * w * T[2] / d]); [re[i], im[i]] = mul([re[i], im[i]], H); }
  fft(re, im, true); let m = 0; for (let i = 5000; i < n - 5000; i++) m = Math.max(m, Math.abs(re[i] / n)); assert.ok(m > .95 && m < 1.02, 'noise peak after cutting EQ: ' + m); }
// the level tone on its own is the tone on the side: -12 dBFS, a minute, both channels the same
{ const b = M.tone(s, 1, 2), d = new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length)); let m = 0, same = true; for (let i = 0; i < d.length; i += 2) { m = Math.max(m, d[i]); same = same && d[i] === d[i + 1]; } assert.ok(same && d.length === 60 * 44100 * 2 && Math.abs(20 * Math.log10(m / 32767) + 12) < .05); }
// every stop comes before the spokes get louder, and the cut sheet gives the same times as the order of play
{ const fs = require('fs'), path = require('path'), secs = t => t.split(':').reduce((a, b) => 60 * a + +b, 0), st = M.stops(s), txt = M.order(s, 1, { longest: .1, loud: .25 }, false), sheet = fs.readFileSync(path.join(__dirname, '../cut-sheet.md'), 'utf8');
  const t = r => (146 - r) / 86.36 * s.seconds; [0, 1].forEach(i => assert.ok(secs(st[i]) < t(L.spoke.steps[i][0]) - 1)); assert.deepEqual(st, ['1:45', '3:15', '5:05', '13:12']);
  assert.ok(sheet.includes(`Good places to stop are ${st.slice(0, 3).join(', ')} and ${st[3]}.`) && txt.includes(st.join(', ')));
  for (const x of sheet.matchAll(/^\| (\d+:\d\d) \|/gm)) assert.ok(new RegExp(`^ *${x[1]}  `, 'm').test(txt), x[1] + ' is on the cut sheet but not in the order of play'); }
// wording an independent check asked for; losing it could cost a cutter head or a disc
{ const fs = require('fs'), path = require('path'), has = (f, ...t) => { const x = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\s+/g, ' '); for (const q of t) assert.ok(x.includes(q), f + ' lost: ' + q); };
  has('cut-sheet.md', '5 cm/s peak, sideways', '3 dB below', 'test-tone.wav', "don't cut; tell us first", 'Lift the head before 57 mm', "don't go shallower", 'The spokes stay at 10 cm/s', 'Feel the head during this one too');
  has('photo-sheet.md', 'halfway between the lens and the torch', "the halfway point isn't over the hole", 'Use 2x, never 3x or more', 'Cover each lens with a finger', '--plan test.json'); }
console.log('make_test: ok');
