// node scripts/groove/tests/job.test.js     (needs ffmpeg; about a minute; writes only to a temporary folder)
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { execFileSync, spawnSync } = require('child_process');
const J = require('../job.js'), A = require('../artwork.js'), G = require('../engine.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'groove-job-')), covers = path.join(__dirname, '../page/covers'), date = '2026-12-25';
process.on('exit', () => fs.rmSync(T, { recursive: true, force: true }));
const clone = v => JSON.parse(JSON.stringify(v));

// an asymmetric picture: a black top left quarter, a black bar low on the right
const N = 600, px = Buffer.alloc(N * N, 235); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if ((x < N / 2 && y < N / 2) || (y > 420 && y < 520 && x > 320)) px[y * N + x] = 20;
const art = path.join(T, 'art.png'); fs.writeFileSync(art, A.png(N, N, px));
const n = v => ({ value: v, date, source: 'test' });
const machine = { name: 'test lathe', head: n('stereo'), rpm: n(33.33), lpi: n(176.5), pitch: n('fixed'), rOut: n(146), rIn: n(59.64), maxMinutes: n(18), riaa: n(true), grooveWidthUm: n(65),
  safeVelocity: { ...n(10), as: 'peak', upToHz: 3000, minutes: 20 }, format: { rate: 44100, bits: 24, date, source: 'test' }, speed: { status: 'measured', ppm: 37.5, ppm_unc: 1, wander_deg: 1, rate: 44100, turns: 680, verdict: 'fine', date, source: 'test' } };
const job = { client: 'A <b>label</b> & co', title: 'quarter', machine, artwork: { file: art, rights: { confirmed: true, by: 'someone', date } }, previewApproved: { by: 'someone', date }, testCut: { by: 'someone', date }, options: { kind: 'test', style: 'bold', minutes: .3, velocity: 9 } };
let count = 0; const out = () => path.join(T, 'job' + count++);
const make = (change = () => {}) => { const j = clone(job); change(j); return J.make(j, { base: T, out: out() }); };
const no = (change, ...say) => { let e; const o = out(), j = clone(job); change(j); try { J.make(j, { base: T, out: o }); } catch (x) { e = x; } assert.ok(e instanceof J.Refused, 'should be refused: ' + say); for (const s of say) assert.match(e.message, s); assert.ok(!fs.existsSync(o)); return e.reasons; };
const wav = f => { const b = fs.readFileSync(f), bits = b.readUInt16LE(34), ch = b.readUInt16LE(22), k = bits / 8, m = (b.length - 44) / k, x = new Float32Array(m), float = b.readUInt16LE(20) === 3;
  assert.equal(b.readUInt32LE(40), b.length - 44); assert.equal(b.readUInt32LE(4), b.length - 8); assert.equal(b.readUInt32LE(28), b.readUInt32LE(24) * ch * k); assert.equal(b.readUInt16LE(32), ch * k);
  for (let i = 0; i < m; i++) x[i] = float ? b.readFloatLE(44 + i * k) : b.readIntLE(44 + i * k, k) / 2 ** (bits - 1); return { x, bits, ch, float, rate: b.readUInt32LE(24) }; };
const file = (r, k) => path.join(r.dir, r.record.files[k].name);
const rms = (x, a, m) => { let s = 0; for (let i = a; i < a + m; i++) s += x[i] * x[i]; return Math.sqrt(s / m); };

// ---- the sound puts the picture where the artwork has it, after the silence, speed corrected
{ const r = make(), s = r.record.settings, w = wav(file(r, 'side')); assert.equal(w.bits, 24); assert.equal(w.ch, 1); assert.equal(s.rpm, 100 / 3); assert.equal(s.ppm, 37.5);
  assert.equal(s.leadTurns, 3); assert.equal(w.x.length, s.leadSamples + s.samples); assert.ok(w.x.subarray(0, s.leadSamples).every(v => v === 0));
  assert.ok(Math.abs(s.leadSamples - 3 * 1.8 / (1 + 37.5e-6) * 44100) < 1); assert.ok(Math.abs(s.rOut - (146 - 3 * 25.4 / 176.5)) < 1e-9);
  let good = 0, all = 0; const per = s.period * s.rate;
  for (let t = 1; t < s.turns - 1; t++) for (let k = 0; k < 48; k++) { const a = (k + .5) / 48, q = (s.rOut - (t + a) * s.pitch) / s.rOut / 2, X = (.5 - Math.sin(a * 2 * Math.PI) * q) * N, Y = (.5 - Math.cos(a * 2 * Math.PI) * q) * N;
    const near = [X - N / 2, Y - N / 2, Y - 420, Y - 520, X - 320].some(d => Math.abs(d) < 25); if (near) continue;
    const loud = rms(w.x, Math.round(s.leadSamples + (t + a) * per) - 300, 600) > .1, dark = px[Math.floor(Y) * N + Math.floor(X)] < 100; all++; good += loud === dark; }
  assert.ok(all > 200 && good / all > .97, `${good} of ${all}`);
  // the preview shows the same thing, the right way round
  const p = A.read(file(r, 'preview')), at = (x, y) => p.data[4 * (Math.round((y * 145 / 150.5 + 1) / 2 * p.height) * p.width + Math.round((x * 145 / 150.5 + 1) / 2 * p.width))];
  assert.ok(at(-.7055, -.7055) < 60 && at(.7055, -.7055) > 200 && at(-.7055, .7055) > 200);
  // the tone is exactly as loud as the loudest hiss will be in the groove
  const t = wav(file(r, 'tone')).x, mid = t.subarray(5 * 44100, 6 * 44100); assert.ok(Math.abs(20 * Math.log10(Math.max(...mid)) + 6) < .02);
  // the sheet carries the numbers, escapes what the client typed, and makes no claim
  const h = fs.readFileSync(file(r, 'sheet'), 'utf8'); assert.ok(h.includes('146.00 mm') && h.includes('TEST CUT') && h.includes(r.record.files.side.sha256) && h.includes('You decide the final level') && h.includes('46.00 mm')); assert.ok(!h.includes('<b>label'));
  // made again from its own folder: the same bytes
  const g = J.again(r.dir, out()); assert.ok(g.same); assert.equal(g.record.id, r.record.id); assert.deepEqual(g.changed, []);
  assert.throws(() => J.make(clone(job), { base: T, out: r.dir }), /already exists/); }
assert.notEqual(make(j => { j.options.seed = 2; }).record.files.side.sha256, make().record.files.side.sha256);

// ---- what the cutter is told
const text = r => fs.readFileSync(file(r, 'sheet'), 'utf8').replace(/<[^>]+>/g, '');
{ const t = text(make(j => { j.options.velocity = 5; }));
  for (const re of [/5 cm\/s peak sideways = 3\.5 cm\/s rms sideways = 2\.5 cm\/s rms in each channel/, /3\.0 dB below the usual reference of 7 cm\/s peak \(5 rms\)/, /60 to 70 µm wide, not shallower/, /On scrap first: set the level from the separate tone file/, /normal lead-in\. At 146\.00 mm/, /normal lead-out and locked groove/, /still playing at 59\.64 mm, stop and lift the head there, whatever is playing/, /differs from this sheet, don't cut\. Tell us/]) assert.match(t, re);
  const u = text(make(j => { j.options.mode = 'vertical'; j.options.velocity = 9.5; })); assert.match(u, /±15 µm up and down/); assert.match(u, /2\.6 dB above/); }

// ---- real groove speed: an independent minimum-phase recording curve, by cepstrum, must agree with the job's own meter
{ const r = make(j => { j.options.velocity = null; }), s = r.record.settings, w = wav(file(r, 'side')).x.subarray(s.leadSamples), M = 2048, C = Array.from({ length: M }, (_, i) => Math.cos(2 * Math.PI * i / M)), S = Array.from({ length: M }, (_, i) => Math.sin(2 * Math.PI * i / M));
  const L = Array.from({ length: M }, (_, k) => -Math.log(G.riaa(Math.min(k, M - k) * 44100 / M))), cep = C.map((_, q) => { let v = 0; for (let k = 0; k < M; k++) v += L[k] * C[k * q % M]; return v / M * (q === 0 || q === M / 2 ? 1 : q < M / 2 ? 2 : 0); });
  const H = C.map((_, k) => { let a = 0, b = 0; for (let q = 0; q <= M / 2; q++) { a += cep[q] * C[k * q % M]; b -= cep[q] * S[k * q % M]; } return [Math.exp(a) * Math.cos(b), Math.exp(a) * Math.sin(b)]; });
  const h = C.slice(0, 400).map((_, n) => { let v = 0; for (let k = 0; k < M; k++) v += H[k][0] * C[k * n % M] - H[k][1] * S[k * n % M]; return v / M; });
  let peak = 0; for (let i = 0; i < w.length; i++) { let v = 0; for (let k = 0; k < h.length && k <= i; k++) v += h[k] * w[i - k]; peak = Math.max(peak, Math.abs(v)); }
  const real = peak / 10 ** (s.toneDb / 20) * s.velocity; assert.ok(Math.abs(real / s.realPeakVelocity - 1) < .02, `${real} ${s.realPeakVelocity}`);
  assert.ok(s.velocity < 10 && s.realPeakVelocity > s.velocity && s.realPeakVelocity <= 10.001); assert.ok(r.record.warnings.some(t => /brought down from 10/.test(t)));
  no(j => { j.options.velocity = 10; }, /at the edges of shapes the groove would reach/); }

// ---- settings straight from read_test.py's file
{ const next = { velocity: 5, lo: 1000, hi: 3000, envelope: 'noise', mode: 'vertical', invert: false, ppm: -120, lpi: 176.5, smallestDetailMm: 1.5, toneCurve: [[0, 0], [.5, .3], [1, 1]], style: 'bold' }, f = path.join(T, 'next.json');
  fs.writeFileSync(f, JSON.stringify({ verdict: 'bold', next, measured: { bend_deg: 2 } }));
  const use = (change = () => {}) => j => { j.machine.speed = { status: 'unmeasured' }; j.options = { kind: 'test', minutes: .3, settings: 'next.json' }; change(j); }, r = make(use()), s = r.record.settings, o = r.record.request.options;
  assert.deepEqual([s.velocity, s.envelope, s.ppm, s.channels, s.expectedTwistDeg, o.invert, o.style, o.mode], [5, 'noise', -120, 2, 2, false, 'bold', 'vertical']); assert.deepEqual(s.toneCurve, next.toneCurve); assert.ok(r.record.warnings.some(t => /1\.5 mm/.test(t)));
  assert.ok(s.realPeakVelocity < 5.6, s.realPeakVelocity); assert.ok(J.again(r.dir, out()).same); assert.match(text(r), /used for the test disc/);
  assert.notEqual(make(use(j => { j.options.toneCurve = [[0, 0], [1, 1]]; })).record.files.side.sha256, r.record.files.side.sha256);
  assert.equal(make(use(j => { j.options.velocity = 4; })).record.settings.velocity, 4);
  no(use(j => { j.options.style = 'fine'; }), /only good enough for bold/); no(use(j => { j.machine.lpi.value = 170; }), /test disc was cut at 176\.5/); no(use(j => { j.machine.head.value = 'mono'; }), /stereo head/);
  no(use(j => { j.machine.speed = clone(machine.speed); }), /They should agree/); no(use(j => { j.options.toneCurve = [[0, 0], [0, 2]]; }), /toneCurve/);
  no(use(j => { j.options.settings = { verdict: 'stop', next: null }; }), /said "stop"/); no(use(j => { j.options.settings = { next, measured: { bend_deg: 9 } }; }), /wandered 9\.0 degrees/); no(use(j => { j.options.settings = { ...next, hi: 8000 }; }), /only stated up to 3000/); }

// ---- formats, and out-of-phase stereo
for (const [rate, bits] of [[48000, 16], [96000, 24], [44100, 32], [88200, '32f']]) {
  const r = make(j => { j.options.mode = 'vertical'; j.options.minutes = .15; j.machine.format = { rate, bits, date, source: 'test' }; j.machine.speed.rate = rate; }), w = wav(file(r, 'side'));
  assert.equal(w.rate, rate); assert.equal(w.ch, 2); assert.equal(w.float, bits === '32f'); assert.equal(w.bits, bits === '32f' ? 32 : bits);
  let peak = 0; for (let i = 0; i < w.x.length; i += 2) { assert.equal(w.x[i], -w.x[i + 1]); peak = Math.max(peak, Math.abs(w.x[i])); } assert.ok(peak > .4 && peak < .502);
  assert.equal(+execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file(r, 'side')], { encoding: 'utf8' }), rate); }

// ---- a drift curve: silence uses its first turns, the picture the rest
{ const curve = Array.from({ length: 700 }, (_, i) => 1.8 + i * 1e-6); fs.writeFileSync(path.join(T, 'curve.json'), JSON.stringify({ turnPeriods: curve, leftover_deg: [1, 2], runs: 2 }));
  const r = make(j => { j.machine.speed = { status: 'measured', curve: 'curve.json', rate: 44100, date, source: 'test' }; }), s = r.record.settings;
  assert.equal(s.leadSamples, Math.round((curve[0] + curve[1] + curve[2]) * 44100)); assert.ok(Math.abs(s.seconds - curve.slice(3, 3 + s.turns).reduce((a, b) => a + b)) < 1e-6); assert.equal(s.expectedTwistDeg, 2); assert.ok(J.again(r.dir, out()).same);
  no(j => { j.machine.speed = { status: 'measured', curve: curve.slice(0, 5), leftover_deg: 1, rate: 44100, date, source: 'test' }; }, /covers 5 turns/); }

// ---- refusals, in plain words
const fine = j => { j.options.style = 'fine'; }, un = j => { j.machine.speed = { status: 'unmeasured' }; };
no(j => { fine(j); un(j); }, /has not been measured, and a fine picture would twist/);
no(j => { j.options = { kind: 'final', style: 'bold' }; un(j); }, /test cut only/);
no(j => { fine(j); j.machine.speed.wander_deg = 4; }, /isn't steady enough/);
no(j => { j.machine.speed.verdict = 'record longer'; }, /verdict/); no(j => { j.machine.speed.rate = 48000; }, /different clocks/); no(j => { delete j.machine.speed.ppm_unc; }, /missing ppm/);
no(j => { j.options.minutes = null; j.machine.lpi.value = 200; }, /too long: 20\.4 minutes.*18.*176 grooves per inch or fewer/);
no(j => { j.options.minutes = null; j.machine.safeVelocity.minutes = 5; }, /time the head can hold/);
no(j => { j.machine.pitch.value = 'variable'; }, /spacing is variable/);
no(j => { delete j.machine.safeVelocity.as; }, /what kind of figure/); no(j => { j.machine.safeVelocity = { ...j.machine.safeVelocity, as: 'rms', value: 5 }; }, /safe level of 7\.1 cm\/s peak/);
no(j => { j.options.velocity = 12; }, /over the stated safe level of 10/); no(j => { j.options.hi = 5000; }, /only stated up to 3000/);
no(j => { j.options.lo = 500; j.options.velocity = 10; j.machine.lpi.value = 250; j.options.minutes = .3; }, /touch/);
no(j => { j.artwork.rights.confirmed = false; }, /rights are not confirmed/); no(j => { delete j.artwork.rights; }, /rights are not confirmed/); no(j => { j.artwork.rights.date = '2026-02-31'; }, /rights/);
{ const s = path.join(T, 'small.png'); fs.writeFileSync(s, A.png(300, 300, Buffer.alloc(9e4, 9))); no(j => { j.artwork.file = s; }, /too small: 300/); no(j => { j.artwork.file = 'nothing.png'; }, /missing/); fs.writeFileSync(s, 'not a picture'); no(j => { j.artwork.file = s; }, /can't be read/); }
no(j => { j.options.crop = { x: .5, y: 0, size: .9 }; }, /not a square inside/);
no(j => { j.options.mode = 'vertical'; j.machine.head.value = 'mono'; }, /needs a stereo head/);
for (const k of ['head', 'rpm', 'lpi', 'pitch', 'rOut', 'rIn', 'maxMinutes', 'riaa', 'safeVelocity']) { no(j => { delete j.machine[k]; }, /doesn't give/); no(j => { j.machine[k].value = null; }, /doesn't give/); no(j => { j.machine[k].source = ''; }, /when and from whom/); }
no(j => { delete j.machine.format; }, /file format/); no(j => { j.machine.lpi.value = '176'; }, /impossible/);
no(j => { j.machine = 'example'; }, /only be used for a rehearsal/); no(j => { j.options.speling = 1; }, /no option called/);
no(j => { j.options = { kind: 'final' }; delete j.testCut; delete j.previewApproved; }, /approved test cut/, /approved the preview/); no(j => { j.options.kind = 'final'; }, /only for tests/);
assert.ok(no(j => { j.artwork.rights = null; j.machine.pitch.value = 'variable'; j.options.velocity = 20; }, /rights/).length >= 3); // all reasons at once
assert.throws(() => J.make(clone(job), { base: T, out: path.join(__dirname, 'x') }), /public/);
assert.deepEqual(fs.readdirSync(T).filter(f => f.startsWith('.making')), []);

// ---- the command line, a full side with the example machine
{ fs.writeFileSync(path.join(T, 'job.json'), JSON.stringify({ ...job, title: 'full', machine: 'example', artwork: { ...job.artwork, file: 'art.png' }, options: { kind: 'rehearsal', style: 'bold' } }));
  const cli = (...a) => spawnSync('node', [path.join(__dirname, '../job.js'), ...a], { encoding: 'utf8' }), d = path.join(T, 'full'), r = cli('make', path.join(T, 'job.json'), d); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /18\.0 minutes/);
  const rec = JSON.parse(fs.readFileSync(path.join(d, 'job.json'))); assert.match(rec.files.side.name, /^REHEARSAL-DO-NOT-CUT/); assert.match(fs.readFileSync(path.join(d, 'cut-sheet.html'), 'utf8'), /REHEARSAL\. DO NOT CUT/);
  assert.equal(cli('make', path.join(T, 'job.json'), d).status, 2); }

// ---- the artwork check on the 21 covers. This pins our own judgement by eye; it proves nothing about discs
{ const s = {}; for (const f of fs.readdirSync(covers)) { const img = A.read(path.join(covers, f)), r = A.check(img, { suggest: false }); s[f.replace('.jpg', '')] = r; assert.ok(r.score >= 0 && r.score <= 90 && r.reasons.length >= 2 && ['fine', 'bold'].includes(r.style)); }
  assert.equal(Object.keys(s).length, 21);
  const worst = Math.min(...['muriel', 'bad-fortune', 'method-to-her-madness', 'my-happiness-is-not-held-by-others'].map(k => s[k].score)); for (const k of ['what-now', 'vulture-in-the-snow', 'rad-typo', 'birthday-cake']) assert.ok(s[k].score < worst - 20, k);
  const says = (k, re) => assert.ok(s[k].reasons.some(t => re.test(t)), k + ' ' + re); says('vulture-in-the-snow', /texture/); says('rad-typo', /relies on colour/); says('birthday-cake', /middle part/); says('the-one-we-didnt-get-to-record-with-steve-albini', /lettering/); assert.equal(s['frontal-lobe-fritz'].style, 'bold'); assert.equal(s['album-liminal-depths'].style, 'fine');
  console.log(Object.entries(s).sort((a, b) => b[1].score - a[1].score).map(([k, r]) => `  ${r.score} ${r.style} ${k}`).join('\n')); }
// a wide picture with everything on the left: the automatic crop finds it
{ const W = 1200, g = Buffer.alloc(W * N, 128); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const r = Math.hypot(x - 300, y - 300); if (r > 150 && r < 280) g[y * W + x] = Math.floor((Math.atan2(y - 300, x - 300) + 4) * 1.3) % 2 ? 235 : 20; }
  const w = path.join(T, 'wide.png'); fs.writeFileSync(w, A.png(W, N, g)); const c = A.check(A.read(w)); assert.ok(c.suggestedCrop && c.suggestedCrop.crop.x < .1 && c.suggestedCrop.score > c.score + 20, JSON.stringify(c));
  const r = make(j => { j.artwork.file = w; j.options.crop = 'auto'; }); assert.ok(r.record.request.options.crop.x < .1); assert.ok(r.record.warnings.some(t => /cropped/.test(t))); assert.ok(J.again(r.dir, out()).same); }
console.log('job: ok');
