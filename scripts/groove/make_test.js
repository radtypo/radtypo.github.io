#!/usr/bin/env node
/* The one test disc: 12", 600 turns, 18 minutes, every question on one side.
     node scripts/groove/make_test.js out/test          writes test-mono.wav, test-stereo.wav, their level tones (test-tone.wav, test-tone-stereo.wav), test.txt (order of play), test.json (layout)
     node scripts/groove/make_test.js --plan -          layout only, as JSON (read_test.py reads this: one description of the disc, not two)
   Options as make_side.js: --lpi --ppm --rOut --rIn --curve curve.json --riaa false --cover cover.jpg
   Also: --only mono|stereo, --top 10 (loudest level, cm/s peak; the lower levels scale with it).
   The stereo file has up-and-down (vertical) patches, for a stereo head only: a mono head cancels them to silence.

   Everything is an annular sector: r1 > r0 in mm, a0 < a1 in degrees anticlockwise from 12 o'clock on the finished disc.
   v is groove speed in cm/s peak at --top 10; sig: 0 constant 1-3 kHz, 1 noise 1-3 kHz, 2 constant 3-8 kHz, 3 the 1 kHz tone. */
const fs = require('fs'), path = require('path'), G = require('./engine.js');
const LEVELS = [2, 5, 10], RIM = [[144, 138], [136.8, 130.8], [129.6, 123.6]], INNER = [[82.6, 76.6], [75.4, 69.4], [68.2, 62.2]], MID = [121.6, 84.6];
const SPOKE = { n: 12, width: 3, heavy: 8, guard: 1.5, r1: 145, r0: 60.6, steps: [[137.4, 2], [130.2, 5], [0, 10]], dash: 3 };
const GREY = [0.32, 1, 2, 3, 4.5, 6, 8, 10], BARS = [6, 3, 2, 1, 0.5], DEG = 180 / Math.PI;

function layout() {
  const items = [], add = o => items.push(Object.assign({ sig: 0, vert: false, fade: 0 }, o));
  add({ kind: 'tone', r1: 146, r0: 145.1, a0: 0, a1: 360, v: 5, sig: 3 });
  // twelve cells of 30 degrees. In a patch row the four recipes repeat every 120 degrees, so the lamp's direction averages out
  const recipe = [['constant', 0, false], ['noise', 1, false], ['high', 2, false], ['vertical', 0, true]];
  for (const [where, rows] of [['rim', RIM], ['inner', INNER]]) rows.forEach(([r1, r0], k) => {
    for (let c = 0; c < 12; c++) {
      const [name, sig, vert] = recipe[c % 4], silent = name === 'high' && k === 2; // nothing above 3 kHz at the top level
      add({ kind: 'patch', name: silent ? 'silent' : name, where, r1, r0, a0: c * 30 + 6, a1: c * 30 + 24, v: silent ? 0 : LEVELS[k], level: LEVELS[k], sig, vert, fade: 2 });
    }
  });
  const [R1, R0] = MID, H = R1 - R0, cell = (c, g = 3.5) => [c * 30 + g, c * 30 + 30 - g];
  // grey steps, twice, in opposite directions and on opposite sides of the disc
  for (const [c, flip] of [[0, false], [6, true]]) GREY.forEach((v, i) => { const h = H / GREY.length, k = flip ? GREY.length - 1 - i : i, [a0, a1] = cell(c, 6);
    add({ kind: 'grey', set: flip ? 'b' : 'a', step: i, r1: R1 - k * h, r0: R1 - (k + 1) * h, a0, a1, v, fade: 2, vert: flip }); });
  // lines that cross the groove: the sound must switch on and off quickly
  for (const [c, flip] of [[1, false], [5, true]]) BARS.forEach((w, i) => { const h = H / BARS.length, k = flip ? BARS.length - 1 - i : i, r1 = R1 - k * h - .5, r0 = R1 - (k + 1) * h + .5, [a0, a1] = cell(c), da = w / ((r1 + r0) / 2) * DEG;
    const n = Math.floor(((a1 - a0) / da + 1) / 2), s = (a0 + a1) / 2 - (2 * n - 1) * da / 2;
    for (let j = 0; j < n; j++) add({ kind: 'across', set: flip ? 'b' : 'a', w, r1, r0, a0: s + 2 * j * da, a1: s + (2 * j + 1) * da, v: 10, vert: flip }); });
  // lines that follow the groove: neighbouring turns must differ
  { const [a0, a1] = cell(2), col = i => [a0 + i * (a1 - a0) / 3 + .5, a0 + (i + 1) * (a1 - a0) / 3 - .5];
    for (const [w, i, top, n] of [[6, 0, R1, 3], [3, 1, R1, 3], [2, 1, R1 - 20, 4], [1, 2, R1, 8], [0.5, 2, R1 - 20, 14]]) for (let j = 0; j < n; j++) { const [b0, b1] = col(i); add({ kind: 'along', w, r1: top - 2 * j * w, r0: top - (2 * j + 1) * w, a0: b0, a1: b1, v: 10 }); } }
  { const [a0, a1] = cell(3); add({ kind: 'plain', r1: R1, r0: R0, a0, a1, v: 10, fade: 2 }); }        // plain hiss: any picture seen in here is not ours
  { const [a0, a1] = cell(4, 5), t = 7 / 103 * DEG;                                                        // an F, reading upright with the rim at the top: catches a mirrored disc
    add({ kind: 'letter', r1: R1 - 1, r0: R0 + 1, a0: a1 - t, a1, v: 10 });
    add({ kind: 'letter', r1: R1 - 1, r0: R1 - 8, a0, a1: a1 - t, v: 10 });
    add({ kind: 'letter', r1: R1 - 16, r0: R1 - 23, a0: a0 + 5, a1: a1 - t, v: 10 }); }
  for (let c = 7; c < 12; c++) { const [a0, a1] = cell(c, 3); // the cover, exactly where it would sit on a whole picture side
    add({ kind: 'cover', part: 'outer', r1: R1, r0: (R1 + R0) / 2, a0, a1, v: 10 }); add({ kind: 'cover', part: 'inner', r1: (R1 + R0) / 2, r0: R0, a0, a1, v: 10, vert: true }); }
  return { items, spoke: SPOKE, levels: LEVELS, grey: GREY, bars: BARS, mid: MID };
}

// what should play at radius r (mm, on the 146..59.64 layout) and angle deg: {v, sig, vert} ; tone(r, deg) gives 0..1 for the cover
function make(L, tone, floor) {
  const S = L.spoke, smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : (1 - Math.cos(Math.PI * x)) / 2;
  let lastR = NaN, near = [];
  return (r, deg, o) => {
    o.v = 0; o.sig = 0; o.vert = false;
    if (r <= S.r1 && r > S.r0) {
      const k = Math.round(deg / 30), d = Math.abs(deg - k * 30), half = (k % 12 === 0 ? S.heavy : S.width) / 2, mm = Math.PI / 180 * r;
      if (d < half + S.guard) {
        if (d < half) { o.v = S.steps.find(q => r > q[0])[1] * smooth((half - d) * mm / .5) * smooth((r - S.r0) / .4); o.vert = Math.floor((S.r1 - r) / S.dash) % 2 === 1; }
        return o;
      }
    }
    if (!(Math.abs(r - lastR) < .01)) { near = L.items.filter(i => r < i.r1 + .02 && r > i.r0 - .02); lastR = r; }
    for (const i of near) {
      if (r > i.r1 || r <= i.r0 || deg < i.a0 || deg >= i.a1 || i.v === 0) continue;
      let g = 1; if (i.fade) { const mm = Math.PI / 180 * r; g = smooth(Math.min(deg - i.a0, i.a1 - deg) * mm / i.fade) * smooth(Math.min(i.r1 - r, r - i.r0) / .29); } // 2 mm along the groove (4-9 ms), two turns across it
      if (i.kind === 'tone') g = smooth((i.r1 - r) / .15) * smooth((r - i.r0) / .15);
      if (i.kind === 'cover') { const t = tone(r, deg); g = floor + (1 - floor) * t; }
      o.v = i.v * g; o.sig = i.sig; o.vert = i.vert; return o;
    }
    return o;
  };
}

/* The cutting chain lifts the treble (RIAA), so take it out here first. Same phase as the real curve, not only the same
   size: noise put through a filter of the wrong phase comes back with taller peaks (13 cm/s instead of 10). Looped, like the hiss. */
function riaaFilter(x, rate) {
  const N = x.length, y = new Float32Array(N), K = 2 * rate, p = 3180e-6 * K, m = 318e-6 * K, q = 75e-6 * K, w = 2 * Math.PI * 1000;
  const g = Math.hypot(1, w * 3180e-6) * Math.hypot(1, w * 75e-6) / Math.hypot(1, w * 318e-6), d = (1 + p) * (1 + q); // 0 dB at 1 kHz
  const b = [g * (1 + m) / d, 2 * g / d, g * (1 - m) / d], a1 = ((1 + p) * (1 - q) + (1 - p) * (1 + q)) / d, a2 = (1 - p) * (1 - q) / d;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = -N; i < N; i++) { const u = x[i < 0 ? i + N : i], v = b[0] * u + b[1] * x1 + b[2] * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = u; y2 = y1; y1 = v; if (i >= 0) y[i] = v; }
  return y;
}

function signals(s) { // unit peak groove speed; what the file needs to make it
  const make = o => G.hiss(Object.assign({}, s, o)), scale = (x, k) => { for (let i = 0; i < x.length; i++) x[i] *= k; return x; }, eq = f => s.riaa ? G.riaa(f) : 1;
  const a = scale(make({ envelope: 'constant', lo: 1000, hi: 3000, seed: 1 }), eq(1000)), c = scale(make({ envelope: 'constant', lo: 3000, hi: 8000, seed: 3 }), eq(3000));
  let b = make({ envelope: 'noise', lo: 1000, hi: 3000, seed: 2 }); if (s.riaa) b = riaaFilter(b, s.rate);
  const t = new Float32Array(s.rate); for (let i = 0; i < t.length; i++) t[i] = Math.sin(2 * Math.PI * 1000 * i / s.rate);
  return [a, b, c, t];
}

const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// two seconds before the spokes step up; then before the picture, and before the inner patches
const stops = s => [[SPOKE.steps[0][0], 2], [SPOKE.steps[1][0], 2], [MID[0], 0], [INNER[0][0], 0]].map(([r, early]) => clock((146 - r) / 86.36 * s.seconds - early));
function order(s, k, stats, stereo) {
  const at = r => clock((146 - r) / 86.36 * s.seconds), v = x => `${+(x * k).toFixed(1)} cm/s`, L = [];
  const row = (t, text) => L.push(`${t.padStart(5)}  ${text}`);
  L.push(`Order of play (${stereo ? 'stereo' : 'mono'} file, ${s.turns} turns, ${(s.seconds / 60).toFixed(1)} minutes). Levels are peak groove speed.`, 'Everything after the tone is hiss on purpose.', '');
  row('0:00', `Level tone, 1 kHz, steady, ${v(5)} peak. Set your level here.`);
  row(at(145), `Twelve short ticks of hiss every turn from here to the end (the spokes). They start at ${v(2)}.`);
  RIM.forEach(([r], i) => { if (i) row(at(SPOKE.steps[i - 1][0]), i === 1 ? `Spokes go up to ${v(LEVELS[1])}.` : `Spokes go up to ${v(LEVELS[2])} and stay there.`);
    row(at(r), `Outer patches, ${['quiet', 'medium', 'LOUDEST LEVEL'][i]}: ${v(LEVELS[i])}, bursts of about a tenth of a second.${['', ' Some are 3-8 kHz: feel the head during this one.', ' Nothing above 3 kHz. Feel the head again.'][i]}`); });
  row(at(MID[0]), `Picture and fine lines, up to ${v(10)}, on and off all the time. Nothing above 3 kHz. The longest section.`);
  INNER.forEach(([r], i) => row(at(r), `Inner patches, ${['quiet again', 'medium', 'loudest level again'][i]}: ${v(LEVELS[i])}. The spokes stay at ${v(10)}.`));
  row(at(62.2), 'Spokes only.'); row(at(60.6), 'Silence to the end.');
  L.push('', `Loudest level without a break: ${stats.longest.toFixed(2)} seconds at the most.`, `Share of the side spent within 3 dB of the loudest level: ${(100 * stats.loud).toFixed(0)}%.`, `Places to stop: ${stops(s).join(', ')}. Stopping early still leaves a useful disc.`);
  return L.join('\n') + '\n';
}

function render(s, play, sigs, k, stereo, write) {
  const HOP = 16, pk = Math.pow(10, s.peakDb / 20) / 10, zoom = 86.36 / (s.rOut - s.rIn), A = { v: 0 }, B = { v: 0 }, st = { loud: 0, longest: 0, peak: 0 };
  let n = 0, run = 0; const per = s.period * s.rate, top = 10 / Math.SQRT2;
  const where = (i, o) => { let t = i / per; if (s.starts) { while (n < s.turns - 1 && i >= s.starts[n + 1]) n++; t = n + (i - s.starts[n]) / (s.starts[n + 1] - s.starts[n]); }
    if (t >= s.turns) { o.v = 0; return o; } play(146 - t * s.pitch * zoom, (t % 1) * 360, o); if (!stereo) o.vert = false; return o; };
  where(0, B); const len = sigs[0].length;
  for (let from = 0; from < s.samples; from += 1 << 20) {
    const count = Math.min(1 << 20, s.samples - from), out = new Int16Array(count * (stereo ? 2 : 1));
    for (let i = 0; i < count; i += HOP) {
      Object.assign(A, B); where(from + i + HOP, B);
      if (A.v > top) { st.loud++; if (++run > st.longest) st.longest = run; } else run = 0;
      const xa = sigs[A.sig], xb = sigs[B.sig];
      for (let j = 0; j < HOP && i + j < count; j++) {
        const q = from + i + j, f = j / HOP, a = A.v * (1 - f) * xa[q % xa.length], b = B.v * f * xb[q % xb.length], l = pk * k * (a + b);
        if (Math.abs(l) > st.peak) st.peak = Math.abs(l);
        if (!stereo) out[i + j] = Math.round(l * 32767);
        else { out[2 * (i + j)] = Math.round(l * 32767); out[2 * (i + j) + 1] = Math.round(pk * k * ((A.vert ? -a : a) + (B.vert ? -b : b)) * 32767); }
      }
    }
    write(Buffer.from(out.buffer));
  }
  st.loud /= s.samples / HOP; st.longest *= HOP / s.rate; return st;
}

// a minute of the level tone on its own, exactly as loud as the one that starts the side, for setting up on scrap
function tone(s, k, channels) {
  const n = 60 * s.rate, out = new Int16Array(n * channels), pk = Math.pow(10, s.peakDb / 20) * k / 2, fade = .05 * s.rate;
  for (let i = 0; i < n; i++) { const v = Math.round(32767 * pk * Math.min(1, i / fade, (n - 1 - i) / fade) * Math.sin(2 * Math.PI * 1000 * i / s.rate)); for (let c = 0; c < channels; c++) out[channels * i + c] = v; }
  return Buffer.concat([Buffer.from(G.wavHeader(n, s.rate, channels)), Buffer.from(out.buffer)]);
}

function main() {
  const args = process.argv.slice(2), o = { top: 10, cover: path.join(__dirname, '../../images/liminal-depths-release-artwork.jpg') }; let base = null;
  for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) { const v = args[++i]; o[args[i - 1].slice(2)] = isNaN(v) ? v : +v; } else base = args[i];
  if (o.curve) o.turnPeriods = (c => c.turnPeriods || c)(JSON.parse(fs.readFileSync(o.curve, 'utf8')));
  if (o.riaa === 'false') o.riaa = false;
  if (!(o.top > 0 && o.top <= 10)) { console.error('--top must be 10 cm/s or less'); process.exit(1); }
  const s = G.plan(o), k = o.top / 10, L = layout(), floor = Math.pow(10, s.floorDb / 20);
  const info = Object.assign({ turns: s.turns, seconds: s.seconds, lpi: s.lpi, pitch: s.pitch, rOut: s.rOut, rIn: s.rIn, ppm: s.ppm, curve: !!s.turnPeriods, top: o.top, floorDb: s.floorDb, cover: path.basename(o.cover) }, L);
  if (o.plan) { const t = JSON.stringify(info); return o.plan === '-' ? process.stdout.write(t) : fs.writeFileSync(o.plan, t); }
  if (!base) { console.error('give an output name, e.g. node scripts/groove/make_test.js /somewhere/test'); process.exit(1); }
  base = base.replace(/\.wav$/, '');
  const n = 1024, raw = require('child_process').execFileSync('ffmpeg', ['-v', 'error', '-i', o.cover, '-vf', `scale=${n}:${n}:force_original_aspect_ratio=increase,crop=${n}:${n}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
  const map = G.tone({ width: n, height: n, data: raw }, { style: 'fine' }), std = G.plan({}), play = make(L, (r, deg) => G.at(map, std, r, deg / 360), floor), sigs = signals(s), txt = [];
  for (const kind of o.only ? [o.only] : ['mono', 'stereo']) {
    const stereo = kind === 'stereo', f = `${base}-${kind}.wav`, fd = fs.openSync(f, 'w'); fs.writeSync(fd, G.wavHeader(s.samples, s.rate, stereo ? 2 : 1));
    fs.writeFileSync(stereo ? `${base}-tone-stereo.wav` : `${base}-tone.wav`, tone(s, k, stereo ? 2 : 1));
    const st = render(s, play, sigs, k, stereo, b => fs.writeSync(fd, b)); fs.closeSync(fd); txt.push(order(s, k, st, stereo));
    console.log(JSON.stringify({ file: f, turns: s.turns, minutes: +(s.seconds / 60).toFixed(2), peak_dBFS: +(20 * Math.log10(st.peak)).toFixed(2), longest_loud_seconds: +st.longest.toFixed(2), loud_share: +st.loud.toFixed(3) }));
  }
  fs.writeFileSync(base + '.txt', txt.join('\n\n')); fs.writeFileSync(base + '.json', JSON.stringify(info));
}
module.exports = { layout, make, signals, render, riaaFilter, order, stops, tone };
if (require.main === module) main();
