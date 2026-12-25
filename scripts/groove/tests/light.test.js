// node scripts/groove/tests/light.test.js: page/light.js against optics.py (light.fixture.json, made by light_fixture.py)
const L = require('../page/light.js'), assert = require('assert'), F = require('./light.fixture.json'), spec = { rOut: 146, rIn: 59.64, rpm: 100 / 3, lpi: 176.5 };
let checked = 0, worst = 0, bad = [];
for (const c of F.cases) {
  const probe = L.probe(spec, c.options), turns = F.turns[c.options.light], top = Math.max(...c.values.flat());
  F.levels.forEach((g, k) => F.radii.forEach((r, i) => turns.forEach((t, j) => {
    const want = c.values[k][i * turns.length + j], got = probe(r, t, g);
    // visible: over 3% of the brightest groove, and over 0.4% of white paper (a third of what black lacquer itself scatters)
    if (want < .03 * top || want < .004) { assert.ok(got < Math.max(.06 * top, .008), JSON.stringify([c.options, r, t, g, want, got])); return; }
    const e = Math.abs(got / want - 1); checked++; worst = Math.max(worst, e); if (e > .1) bad.push([JSON.stringify(c.options), r, t, g, want, +got.toFixed(4)].join(' '));
  })));
}
console.log(`light: ${checked} visible points, worst difference ${(100 * worst).toFixed(1)}%, ${bad.length} over 10%`); if (bad.length) console.log(bad.slice(0, 25).join('\n'));
assert.equal(bad.length, 0); assert.ok(checked > 500);
// a loud patch up and to the right is dark there under a torch, and nowhere mirrored
const N = 300, mm = 1, px = (img, x, y) => img[4 * (Math.round(N / 2 - y) * N + Math.round(N / 2 + x))], levelAt = (r, a) => { const x = -Math.sin(a * 2 * Math.PI) * r, y = Math.cos(a * 2 * Math.PI) * r; return x > 60 && y > 30 ? 1 : .03; };
let img = L.shade({ N, mmPerPx: mm, spec, levelAt }, {}); assert.ok(px(img, 80, 60) < .75 * px(img, -80, 60) && px(img, 80, 60) < .75 * px(img, 80, -60));
// a level array gives the same photo as a function
const map = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = x + .5 - N / 2, Y = N / 2 - y - .5; map[y * N + x] = levelAt(Math.hypot(X, Y), (Math.atan2(-X, Y) / 2 / Math.PI + 1) % 1); }
const same = L.shade({ N, mmPerPx: mm, spec, levelAt: map }, {}); assert.ok(same.every((v, i) => Math.abs(v - img[i]) <= 1));
// the desk lamp's strip turns with the lamp, anticlockwise
img = L.shade({ N, mmPerPx: mm, spec, levelAt: () => .5 }, { light: 'desk', lampAngleDeg: 90 }); assert.ok(px(img, -100, 0) > 1.25 * px(img, 0, 100) && px(img, -100, 0) > 1.25 * px(img, -100, 60));
for (const light of ['torch', 'desk', 'window']) for (const mode of ['lateral', 'vertical']) { const n = 700, m = new Float32Array(n * n).map((_, i) => (i % 97) / 97); L.shade({ N: 50, mmPerPx: 6, spec, levelAt: () => 1 }, { velocity: 1 });
  const t = process.hrtime.bigint(); L.shade({ N: n, mmPerPx: 310 / n, spec, levelAt: m }, { light, mode }); const a = process.hrtime.bigint(); L.shade({ N: n, mmPerPx: 310 / n, spec, levelAt: m }, { light, mode }); console.log(`${light} ${mode}: ${Number(a - t) / 1e6 | 0} ms, again ${Number(process.hrtime.bigint() - a) / 1e6 | 0} ms`); }
console.log('light: ok');
