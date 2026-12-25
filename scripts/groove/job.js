#!/usr/bin/env node
/* groove picture: one job in, one folder out.

     node scripts/groove/job.js check cover.jpg [more.jpg ...]       how readable will this cover be?
     node scripts/groove/job.js make  job.json [folder]              folder defaults to ~/groove-jobs/<job id>
     node scripts/groove/job.js again old-folder new-folder          make the same file again and prove it

   job.json (tests/job.test.js has working ones):
     { "client": "a label", "title": "a record", "machine": "example",       <- machines/example.json, or a path
       "artwork": { "file": "cover.jpg", "rights": { "confirmed": true, "by": "name", "date": "2026-12-25" } },
       "options": { "kind": "rehearsal", "style": "bold" } }

   kind   rehearsal   any machine, even the example. Marked do not cut.
          test        (default) a real machine; an unmeasured speed is allowed for bold only
          final       also needs a measured speed, "previewApproved" and "testCut" (each {by, date}) in the job
   other options, with their defaults: style bold|fine (what the check suggests), crop none|"auto"|{x,y,size} (fractions of
   the short side), mode lateral|vertical, leadIn 5 (seconds), minutes (tests only: just the outer part of the side),
   contrast 1, invert true, velocity (cm/s peak, sideways: 10, or less so that even the overshoot at edges stays under the
   safe level), lo 1000, hi 3000, envelope constant|noise, toneCurve, floorDb -30, peakDb -6, seed 1.
   settings   what read_test.py saved with --json (a path, or the object). It fills in level, band, envelope, mode, invert,
              tone curve and ppm from the real test disc, and rules out fine if the disc wasn't good enough for it. Anything the job sets itself wins.

   Speed fields use speed.py's names, so its --out file can be pasted in: {"status": "measured", "ppm", "ppm_unc",
   "wander_deg", "rate", "turns", "verdict", "date", "source"} or {"status": "measured", "curve": "curve.json", "rate", ...}.

   No disc has been cut. What this makes is untested, and the cut sheet says so. Needs ffmpeg to read pictures. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { execFileSync } = require('child_process');
const G = require('./engine.js'), A = require('./artwork.js'), { riaaFilter } = require('./make_test.js');

const FINE_DEG = 2.5, BOLD_DEG = 8;   // the most twist, rim to centre, each style is allowed: same as speed.py
const MIN_PIXELS = 512;               // the engine's picture grid
const OPTIONS = { kind: 'test', style: null, crop: null, mode: 'lateral', leadIn: 5, minutes: null, contrast: 1, invert: true, velocity: null, lo: 1000, hi: 3000, envelope: 'constant', toneCurve: null, settings: null, floorDb: -30, peakDb: -6, seed: 1 };
const LIMITS = { leadIn: [0, 60], minutes: [.05, 60], contrast: [.5, 2], velocity: [.5, 30], lo: [500, 10000], hi: [600, 12000], floorDb: [-60, -12], peakDb: [-20, -1], seed: [0, 4294967295] };

class Refused extends Error { constructor(reasons) { super('Refused:\n' + reasons.map(r => '  - ' + r).join('\n')); this.reasons = reasons; } }
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const isDate = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
const PEAK = { peak: 1, rms: Math.SQRT2, 'rms per channel': 2 };    // how a cutter may state a level -> cm/s peak, sideways (45/45 head)
const REF = 5 * Math.SQRT2;                                       // the usual 0 dB: 5 cm/s rms sideways, 7 peak
const signed = x => !!x && typeof x.by === 'string' && !!x.by.trim() && isDate(x.date);
const num = v => typeof v === 'number' && Number.isFinite(v);
const slug = t => String(t).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'untitled';
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Refused([`Can't read ${f}: ${e.message}`]); } };

function loadMachine(m, base) {
  let dir = base;
  if (typeof m === 'string') {
    const file = [path.resolve(base, m), path.join(__dirname, 'machines', m + '.json')].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) throw new Refused([`No machine called "${m}". Profiles live in ${path.join(__dirname, 'machines')}.`]);
    dir = path.dirname(file); m = readJson(file);
  }
  if (!m || typeof m !== 'object') throw new Refused(['The job names no machine.']);
  m = JSON.parse(JSON.stringify(m));
  if (m.speed && typeof m.speed.curve === 'string') { const c = readJson(path.resolve(dir, m.speed.curve)); m.speed.curve = c.turnPeriods || c; if (c.leftover_deg && m.speed.leftover_deg == null) m.speed.leftover_deg = c.leftover_deg; }
  return m;
}

// read_test.py's file, or just its "next" part -> {next, bend}
function loadSettings(v, base) {
  if (v == null) return null;
  if (typeof v === 'string') v = readJson(path.resolve(base, v));
  if (!v || typeof v !== 'object') throw new Refused(['"settings" is not a file from read_test.py.']);
  if ('verdict' in v && !v.next) throw new Refused([`The test disc gave no settings to use. read_test.py said "${v.verdict}".`]);
  return v;
}
const FROM_DISC = ['velocity', 'lo', 'hi', 'envelope', 'mode', 'invert', 'toneCurve'];

// every reason to say no, in plain words, plus the settings if there is none. velocity: a lower level to try instead
function settle(job, m, img, check, velocity) {
  const no = [], warn = [], o = Object.assign({}, OPTIONS), given = job.options || {}, disc = given.settings, next = disc && (disc.next || disc);
  if (next) for (const k of FROM_DISC) if (next[k] != null) o[k] = next[k];
  for (const [k, v] of Object.entries(given)) { if (!(k in OPTIONS)) no.push(`There is no option called "${k}".`); else if (v != null) o[k] = v; }
  const oneOf = (k, list) => { if (!list.includes(o[k])) no.push(`"${k}" must be ${list.join(' or ')}.`); };
  oneOf('envelope', ['constant', 'noise']);
  if (next && next.style === 'bold' && o.style === 'fine') no.push('The test disc was only good enough for bold.');
  const c = o.toneCurve; if (c != null && !(Array.isArray(c) && c.length > 1 && c.every((p, i) => Array.isArray(p) && p.length === 2 && p.every(v => num(v) && v >= 0 && v <= 1) && (!i || p[0] > c[i - 1][0])))) no.push('"toneCurve" must be a rising list of pairs from 0 to 1, as read_test.py writes it.');
  oneOf('kind', ['rehearsal', 'test', 'final']); oneOf('mode', ['lateral', 'vertical']); oneOf('invert', [true, false]);
  o.style = o.style || (next && next.style === 'bold' ? 'bold' : check.style); oneOf('style', ['bold', 'fine']);
  for (const [k, [a, b]] of Object.entries(LIMITS)) if (o[k] != null && !(num(o[k]) && o[k] >= a && o[k] <= b)) no.push(`"${k}" must be a number from ${a} to ${b}.`);
  if (num(o.lo) && num(o.hi) && o.hi - o.lo < 100) no.push('"hi" must be at least 100 Hz above "lo".');
  if (!Number.isInteger(o.seed)) no.push('"seed" must be a whole number.');
  for (const k of ['client', 'title']) if (typeof job[k] !== 'string' || !job[k].trim()) no.push(`The job has no ${k}.`);
  const final = o.kind === 'final';

  // rights and approvals
  const r = (job.artwork || {}).rights;
  if (!r || r.confirmed !== true || !signed(r)) no.push('Artwork rights are not confirmed. The client must say they own the picture or have a licence to use it here: who said so, and when.');
  if (final && !signed(job.previewApproved)) no.push('The client has not approved the preview ("previewApproved": who and when). The label hides the middle, and only a person can tell if that matters.');
  if (final && !signed(job.testCut)) no.push('No approved test cut from this machine ("testCut": who and when). Make a job of kind "test" first.');

  // artwork
  const px = Math.round(check.crop.size * Math.min(img.width, img.height));
  if (px < MIN_PIXELS) no.push(`The artwork is too small: ${px} pixels across the part used, and it needs at least ${MIN_PIXELS}. Ask for the original file.`);
  if (img.transparent) warn.push('The artwork has see-through parts. They have been treated as white.');
  if (check.score < 50) warn.push(`The artwork check gives this cover ${check.score} out of 90. Show the client the preview before going further.`);

  // the machine's numbers: each needs a value, a date and a source
  if (m.unmeasuredExample && o.kind !== 'rehearsal') no.push(`"${m.name}" is an example with invented numbers. It can only be used for a rehearsal.`);
  const bad = {}, get = (k, what, ok) => {
    const e = m[k];
    if (!e || e.value == null) { no.push(`The machine profile doesn't give ${what}.`); bad[k] = 1; return NaN; }
    if (!isDate(e.date) || !e.source) no.push(`The machine profile doesn't say when and from whom ${what} came.`);
    if (!ok(e.value)) { no.push(`The machine profile gives an impossible figure for ${what}: ${JSON.stringify(e.value)}.`); bad[k] = 1; return NaN; }
    return e.value;
  };
  const within = (a, b) => v => num(v) && v >= a && v <= b;
  const head = get('head', 'the head type (mono or stereo)', v => v === 'mono' || v === 'stereo');
  let rpm = get('rpm', 'the turntable speed', v => num(v) && (Math.abs(v - 100 / 3) < .1 || v === 45));
  if (Math.abs(rpm - 100 / 3) < .1) rpm = 100 / 3; // 33.33 typed by hand is 100 ppm out
  const lpi = get('lpi', 'the grooves per inch', within(60, 400)), pitch = get('pitch', 'whether the groove spacing is fixed', v => v === 'fixed' || v === 'variable');
  const rOut = get('rOut', 'the outer radius', within(50, 148)), rIn = get('rIn', 'the inner radius', within(40, 147));
  const maxMinutes = get('maxMinutes', 'the longest side', within(1, 40)), riaa = get('riaa', 'whether RIAA is on', v => typeof v === 'boolean');
  const sv = m.safeVelocity || {}, stated = get('safeVelocity', 'the safe level', within(.5, 40)), safe = stated * (PEAK[sv.as] || 1);
  if (stated && !PEAK[sv.as]) no.push('The safe level doesn\'t say what kind of figure it is: "as" must be peak, rms (both sideways) or rms per channel. A mix-up is 3 to 6 dB.');
  if (next && next.lpi != null && lpi && Math.abs(next.lpi - lpi) > .01) no.push(`The test disc was cut at ${next.lpi} grooves per inch and this profile says ${lpi}.`);
  if (pitch === 'variable') no.push('The groove spacing is variable. It would bend the picture: automatic pitch must be off and the spacing fixed for the whole side.');
  if (rIn >= rOut) no.push('The inner radius is not smaller than the outer radius.');
  if (o.mode === 'vertical' && head === 'mono') no.push('A vertical cut needs a stereo head, and this one is mono.');
  const f = m.format || {};
  if (![44100, 48000, 88200, 96000].includes(f.rate) || ![16, 24, 32, '32f'].includes(f.bits)) no.push('The machine profile doesn\'t give a file format we can make (44100, 48000, 88200 or 96000 Hz; 16, 24, 32 or "32f" bits).');
  else if (!isDate(f.date) || !f.source) no.push('The machine profile doesn\'t say when and from whom the file format came.');

  // level
  const target = given.velocity == null; // not fixed by the job, so it may come down
  if (target) o.velocity = velocity || Math.min(o.velocity || 10, safe || 10);
  if (safe) {
    if (o.velocity > safe) no.push(`The level asked for, ${o.velocity} cm/s, peak, is over the stated safe level of ${+safe.toFixed(1)} cm/s peak.`);
    if (!num(sv.upToHz)) no.push('The safe level doesn\'t say up to which pitch it holds.');
    else if (o.hi > sv.upToHz) no.push(`The hiss goes up to ${o.hi} Hz, but the safe level is only stated up to ${sv.upToHz} Hz.`);
    if (!num(sv.minutes)) no.push('The safe level doesn\'t say for how many minutes the head can hold it.');
  }
  const swing = o.velocity * 1e4 / (2 * Math.PI * o.lo); // micrometres either side at the lowest pitch
  let width = 65; if (m.grooveWidthUm && m.grooveWidthUm.value != null) width = get('grooveWidthUm', 'the groove width', within(20, 150)); else warn.push('The groove width is not known; 65 thousandths of a mm is assumed.');
  if (lpi && 25400 / lpi - width - 2 * swing < 5) no.push(`At ${lpi} grooves per inch and this level, neighbouring grooves would touch or nearly touch. Use fewer grooves per inch, a lower level or a higher "lo".`);
  if (o.mode === 'vertical' && swing > .5 * width / 2) no.push('A vertical cut at this level would nearly lift the needle out of the groove. Lower the level.');

  // length
  const nominal = 60 / rpm, step = 25.4 / lpi, lead = Math.ceil(o.leadIn / nominal - 1e-9);
  let turns = Math.floor((rOut - rIn) / step + 1e-9) - lead;
  const longest = Math.min(maxMinutes, num(sv.minutes) ? sv.minutes : Infinity), full = (turns + lead) * nominal / 60;
  if (o.minutes != null) { if (final) no.push('"minutes" is only for tests and rehearsals.'); else turns = Math.min(turns, Math.max(1, Math.round(o.minutes * 60 / nominal))); }
  const minutes = (turns + lead) * nominal / 60;
  if (turns < 1) no.push('There is no room for a picture between those two radii.');
  if (minutes > longest + .02) no.push(`The side is too long: ${minutes.toFixed(1)} minutes, and ${longest === maxMinutes ? 'this cutter\'s limit' : 'the time the head can hold this level'} is ${longest}. ` +
    `Fixes: ${Math.floor(lpi * longest / full)} grooves per inch or fewer if the machine can do it, or stop the picture further from the centre.`);

  // speed
  let sp = m.speed || {};
  if (next && num(next.ppm)) { // the disc itself says how fast the platter ran while cutting
    const turned = d => Math.abs(d) * 360e-6 * full * 60 / nominal, bend = disc.measured && disc.measured.bend_deg;
    if (sp.status === 'measured' && num(sp.ppm) && turned(sp.ppm - next.ppm) > FINE_DEG) no.push(`speed.py measured ${sp.ppm} ppm and the test disc says ${next.ppm}. They should agree: find out why before cutting.`);
    if (f.rate && f.rate !== 44100) no.push(`The test disc's speed is for a 44100 Hz file, and this one is ${f.rate}. They can run off different clocks.`);
    if (!num(bend)) warn.push('The settings don\'t say how much the turntable wandered on the test disc. Give the whole file from read_test.py --json.');
    sp = { status: 'measured', disc: true, ppm: next.ppm, bend: num(bend) ? bend : null };
  }
  if (next && num(next.smallestDetailMm)) warn.push(`On the test disc the smallest line that showed was ${next.smallestDetailMm} mm. Anything finer in the artwork will be lost.`);
  const plan = { ppm: 0 }, limit = o.style === 'fine' ? FINE_DEG : BOLD_DEG; let twist = null;
  if (sp.status !== 'measured') {
    if (o.style === 'fine') no.push('The speed of this machine has not been measured, and a fine picture would twist. Measure it with speed.py, or choose bold.');
    else if (final) no.push('The speed of this machine has not been measured. That is allowed for a test cut only.');
    else warn.push(`Speed not measured. If the turntable is 20 ppm out the picture twists ${(turns * .0072).toFixed(0)} degrees by the last groove; at 100 ppm, ${(turns * .036).toFixed(0)} degrees.`);
  } else if (sp.disc) { plan.ppm = sp.ppm; twist = sp.bend; if (num(twist) && twist > limit) no.push(`The turntable wandered ${twist.toFixed(1)} degrees on the test disc, and ${o.style} allows ${limit}.`); }
  else {
    if (!isDate(sp.date) || !sp.source) no.push('The speed measurement has no date or source.');
    if (f.rate && sp.rate !== f.rate) no.push(`The speed was measured at ${sp.rate || 'an unknown number of'} samples a second, but the file is ${f.rate}. They can run off different clocks: measure again at ${f.rate}.`);
    if (sp.verdict && /again|longer/.test(sp.verdict)) no.push(`speed.py's verdict on this measurement was "${sp.verdict}".`);
    if (sp.curve) {
      const c = sp.curve, left = Array.isArray(sp.leftover_deg) ? Math.max(...sp.leftover_deg) : sp.leftover_deg;
      if (!Array.isArray(c) || !c.every(v => num(v) && Math.abs(v / nominal - 1) < .02)) no.push('The drift curve is not a list of seconds per turn near the right speed.');
      else if (c.length < turns + lead) no.push(`The drift curve covers ${c.length} turns and the side has ${turns + lead}.`);
      else { plan.turnPeriods = c.slice(lead, lead + turns); plan.leadSeconds = c.slice(0, lead).reduce((a, b) => a + b, 0); }
      if (!num(left)) no.push('The drift curve doesn\'t say how well it repeats ("leftover_deg" from speed.py curve).'); else twist = left;
    } else if (!num(sp.ppm) || !num(sp.ppm_unc) || !num(sp.wander_deg)) no.push('The speed measurement is missing ppm, ppm_unc or wander_deg.');
    else if (Math.abs(sp.ppm) > 10000) no.push(`A speed error of ${sp.ppm} ppm is over 1%. Fix the turntable first.`);
    else {
      if (num(sp.turns) && sp.turns < .9 * (turns + lead)) no.push(`The speed was measured over ${sp.turns} turns and the side has ${turns + lead}. Record for as long as the side lasts.`);
      plan.ppm = sp.ppm; twist = sp.wander_deg + 360e-6 * sp.ppm_unc * turns;
    }
    if (num(twist) && twist > limit) no.push(`The measured speed isn't steady enough: up to ${twist.toFixed(1)} degrees of twist, and ${o.style} allows ${limit}.`);
  }
  // reference tone: 1 kHz, cut to exactly the loudest hiss. The file has the RIAA boost taken out, relative to its lowest pitch.
  const toneDb = o.peakDb - (riaa && o.envelope === 'constant' ? 20 * Math.log10(G.riaa(o.lo)) : 0);
  if (toneDb > -.5) no.push('The reference tone would overload the file. Use a lower "peakDb".');
  if (no.length) throw new Refused(no);
  const s = G.plan(Object.assign({ rpm, lpi, riaa, rate: f.rate, rOut: rOut - lead * step, rIn: rOut - (lead + turns) * step, lo: o.lo, hi: o.hi, velocity: o.velocity, peakDb: o.peakDb, floorDb: o.floorDb, seed: o.seed, envelope: o.envelope, toneCurve: o.toneCurve, ppm: plan.ppm }, plan.turnPeriods ? { turnPeriods: plan.turnPeriods } : {}));
  const leadSamples = Math.round((plan.leadSeconds != null ? plan.leadSeconds : lead * s.period) * s.rate);
  return { o, s, lead, leadSamples, bits: f.bits, channels: o.mode === 'vertical' ? 2 : 1, toneDb, needleDown: rOut, twist, warn, safe, target, swing, width, rIn, speed: sp, minutes: (leadSamples + s.samples) / s.rate / 60 };
}

// ---------------------------------------------------------------- sound files

function wavWriter(file, samples, rate, channels, bits) {
  const float = bits === '32f', bytes = float ? 4 : bits / 8, h = Buffer.from(G.wavHeader(samples, rate, channels)), size = samples * channels * bytes;
  if (size + 44 > 0xffffffff) throw new Refused(['The file would be over 4 GB, too big for a WAV.']);
  h.writeUInt32LE(36 + size, 4); h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt32LE(rate * channels * bytes, 28); h.writeUInt16LE(channels * bytes, 32); h.writeUInt16LE(bytes * 8, 34); h.writeUInt32LE(size, 40);
  const fd = fs.openSync(file, 'w'), hash = crypto.createHash('sha256'), put = b => { hash.update(b); fs.writeSync(fd, b); }, top = 2 ** (bytes * 8 - 1) - 1;
  put(h);
  return {
    add(x) {
      const b = Buffer.alloc(x.length * channels * bytes); let p = 0;
      for (let i = 0; i < x.length; i++) {
        const v = Math.max(-1, Math.min(1, x[i])), n = float ? v : Math.round(v * top);
        for (let c = 0; c < channels; c++) { const w = c ? -n : n; if (float) b.writeFloatLE(w, p); else if (bytes === 2) b.writeInt16LE(w, p); else if (bytes === 3) b.writeIntLE(w, p, 3); else b.writeInt32LE(w, p); p += bytes; }
      }
      put(b);
    },
    end() { fs.closeSync(fd); return { bytes: size + 44, sha256: hash.digest('hex') }; }
  };
}
/* What the groove will really do. The cutting chain lifts the treble (RIAA recording curve, minimum phase), and at the edge of a
   shape, where the hiss jumps in level, that overshoots. Feed it the file; .peak is the highest groove speed as a file level. */
function grooveMeter(s) {
  let peak = 0, x1 = 0, x2 = 0, y1 = 0; const T = 1 / s.rate, [a, b, z] = [3180e-6, 75e-6, 318e-6].map(t => Math.exp(-T / t));
  const mag = f => { const w = 2 * Math.PI * f * T, one = p => Math.hypot(1 - p * Math.cos(w), p * Math.sin(w)); return one(a) * one(b) / one(z); };
  // sampled filters fall short at the top: scale so that nowhere in the band is under-read
  let k = 0; for (let i = 0; i <= 50; i++) { const f = s.lo + (s.hi - s.lo) * i / 50; k = Math.max(k, 1 / G.riaa(f) / mag(f)); }
  return { add(x) {
    if (!s.riaa) { for (const v of x) if (Math.abs(v) > peak) peak = Math.abs(v); return; }
    for (let i = 0; i < x.length; i++) { const v = x[i], y = v - (a + b) * x1 + a * b * x2 + z * y1; x2 = x1; x1 = v; y1 = y; if (y > peak) peak = y; else if (-y > peak) peak = -y; }
  }, get peak() { return s.riaa ? peak * k : peak; } };
}
function hissFor(s) { const x = G.hiss(s); return s.envelope === 'noise' && s.riaa ? riaaFilter(x, s.rate) : x; } // the engine leaves RIAA in for noise
function writeSide(file, map, j) {
  const { s } = j, w = wavWriter(file, j.leadSamples + s.samples, s.rate, j.channels, j.bits), hiss = hissFor(s), M = 1 << 20, meter = grooveMeter(s); let top = 0;
  for (let i = 0; i < j.leadSamples; i += M) w.add(new Float32Array(Math.min(M, j.leadSamples - i)));
  for (let i = 0; i < s.samples; i += M) { const x = G.render(map, s, hiss, i, Math.min(M, s.samples - i)); for (const v of x) if (Math.abs(v) > top) top = Math.abs(v); meter.add(x); w.add(x); }
  const done = w.end(); if (top > .999) throw new Refused(['The side would overload the file. Use a lower "peakDb".']);
  j.realPeak = s.velocity * Math.max(1, meter.peak / 10 ** (j.toneDb / 20)); j.filePeakDb = 20 * Math.log10(top); return done;
}
const TONE = { silence: 2, seconds: 10 };
function writeTone(file, j) {
  const r = j.s.rate, a = TONE.silence * r, n = TONE.seconds * r, x = new Float32Array(a + n + r), amp = 10 ** (j.toneDb / 20), fade = .05 * r;
  for (let i = 0; i < n; i++) x[a + i] = amp * Math.min(1, i / fade, (n - i) / fade) * Math.sin(2 * Math.PI * 1000 * i / r);
  const w = wavWriter(file, x.length, r, j.channels, j.bits); w.add(x); return w.end();
}

// what is in the groove, drawn from the same map and the same places as the sound. Not a photo and not a simulation of light.
function preview(map, j, n = 1000) {
  const { s, o } = j, g = Buffer.alloc(n * n, 255), R = 150.5, last = s.rOut - s.turns * s.pitch;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const X = ((x + .5) / n * 2 - 1) * R, Y = ((y + .5) / n * 2 - 1) * R, r = Math.hypot(X, Y); if (r > R) continue;
    let v = r < 50 ? 200 : 40;
    if (r <= s.rOut && r >= last) { const a = (Math.atan2(-X, -Y) / 2 / Math.PI + 1) % 1, t = G.at(map, s, r, a) * G.tipLimit(s, r); v = 255 * (o.invert ? 1 - t : t); }
    g[y * n + x] = v;
  }
  return A.png(n, n, g);
}

// ---------------------------------------------------------------- cut sheet

const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function sheet(job, m, j, id, names, check) {
  const { s, o } = j, mm = v => v.toFixed(2) + ' mm', row = (k, v) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`, mins = `${Math.floor(j.minutes)} min ${String(Math.floor(j.minutes * 60 % 60)).padStart(2, '0')} s`;
  const up = j.channels === 2, way = up ? 'up and down' : 'sideways', d1 = v => +v.toFixed(1), dB = 20 * Math.log10(s.velocity / REF), swing = Math.round(j.swing);
  const level = `<b>${s.velocity} cm/s peak</b> ${way} = ${d1(s.velocity / Math.SQRT2)} cm/s rms ${way} = ${d1(s.velocity / 2)} cm/s rms in each channel of a stereo head. That is <b>${Math.abs(dB).toFixed(1)} dB ${dB < 0 ? 'below' : 'above'}</b> the usual reference of 7 cm/s peak (5 rms) sideways`;
  const banner = { rehearsal: 'REHEARSAL. DO NOT CUT. The machine numbers are not confirmed.', test: 'TEST CUT. Not for sale.', final: 'FINAL SIDE' }[o.kind];
  const bits = j.bits === '32f' ? '32-bit floating point' : j.bits + '-bit';
  const speed = s.turnPeriods ? 'corrected with a measured drift curve' : j.speed.status === 'measured' ? `corrected by ${s.ppm.toFixed(1)} ppm` : 'not measured, not corrected';
  return `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><title>cut sheet ${esc(id)}</title><style>
@page { size: A4; margin: 11mm } body { font: 11px/1.28 'IBM Plex Mono', Menlo, Consolas, monospace; max-width: 188mm; margin: 0 auto; color: #000; background: #fff }
h1 { font-size: 18px; margin: 0 } h2 { font-size: 14px; margin: 7px 0 2px } p { margin: 3px 0 } .b { border: 2px solid; padding: 4px 8px; margin: 6px 0; font-weight: bold }
.top { display: flex; gap: 14px } .top img { width: 52mm; height: 52mm } table { border-collapse: collapse; width: 100% } th, td { text-align: left; vertical-align: top; padding: 1px 8px 1px 0; border-bottom: 1px solid #ccc } th { font-weight: normal; width: 40% }
ol, ul { margin: 0; padding-left: 22px } small { font-size: 9px; word-break: break-all } .w td { height: 17px }
</style></head><body>
<h1>${esc(job.title)}</h1><p>${esc(job.client)} | job ${esc(id)} | machine: ${esc(m.name)}</p>
<div class="b">${banner}</div>
<p>This side is a picture, not music. It is ${mins} of steady hiss that gets louder and quieter, so parts of the groove are rougher than others. It will look like a fault on a meter and it will sound unpleasant. That is intended.</p>
<div class="top"><div><img src="${esc(names.preview)}" alt="drawing of the picture on the disc"><p>A drawing of where the picture goes. Not a photo of a disc.</p></div><table>
${row('speed', (Math.abs(s.rpm - 45) < .1 ? '45' : '33⅓') + ' rpm')}
${row('groove spacing', `${s.lpi} per inch (${(s.pitch * 1000).toFixed(1)} µm), <b>fixed</b>`)}
${row('start the file at', `<b>${mm(j.needleDown)}</b> from the centre`)}
${row('picture', `${mm(s.rOut)} to ${mm(s.rOut - s.turns * s.pitch)}`)}
${row('turns', `${j.lead} silent + ${s.turns}`)}
${row('length', mins)}
${row('inner limit', `<b>${mm(j.rIn)}</b> from the centre`)}
${row('RIAA', s.riaa ? '<b>on</b>, as normal. The file allows for it' : '<b>off</b>. The file expects a flat chain')}
${row('head', j.channels === 2 ? 'stereo, wired normally. Left and right are opposite on purpose: do not sum to mono' : 'mono, or the same signal to both sides')}
${row('groove, no sound', `<b>${j.width - 5} to ${j.width + 5} µm</b> wide, not shallower. It swings about ±${swing} µm ${way}`)}
${row('highest instant', `${j.realPeak.toFixed(1)} cm/s peak, at edges of shapes (safe level given: ${d1(j.safe)} peak)`)}
${row('hiss', `${o.lo} to ${o.hi} Hz`)}
${row('turntable speed', speed)}
</table></div>
<p>Loudest hiss: ${level}.</p>
<h2>Files</h2><table>
${row(names.side, `the side: ${s.rate} Hz, ${bits}, ${j.channels === 2 ? 'stereo' : 'mono'}, highest peak ${j.filePeakDb.toFixed(1)} dBFS`)}
${row(names.tone, `level only: ${TONE.seconds} s of 1 kHz at ${j.toneDb.toFixed(1)} dBFS. Its peak is exactly the peak of the loudest hiss`)}
</table>
<h2>Before cutting</h2><ol>
<li><b>If your spacing, first groove or last groove differs from this sheet, don't cut.</b> Tell us and we'll make a new file.</li>
<li>Turn off automatic pitch and depth, limiter, de-esser, high cut, EQ, normalising and any sample-rate conversion.</li>
<li>On scrap first: set the level from the separate tone file, then cut a minute of the side. Stop if the head gets hot. <b>You decide the final level</b>: if it seems too much for your head, turn it down and note it below.</li>
<li>Cut your normal lead-in. At ${mm(j.needleDown)}, already at the fixed spacing, start the file. Never pause, or the picture breaks.</li>
<li>Finish with your normal lead-out and locked groove. If the file is still playing at ${mm(j.rIn)}, stop and lift the head there, whatever is playing.</li>
<li>${j.speed.status === 'measured' ? `Play it from ${m.speed && m.speed.interface ? `<b>${esc(m.speed.interface)}</b>, the same box` : 'the same box that was'} used ${j.speed.disc ? 'for the test disc' : 'for the speed measurement'}, at ${s.rate} Hz` : `Note which box plays the file. It must run at ${s.rate} Hz`}.</li></ol>
${j.warn.length ? `<h2>Warnings</h2><ul>${j.warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
<h2>Please fill in</h2><table class="w">
${['date, cutter', 'level used (cm/s, peak or rms, or dB below the tone)', 'disc material, stylus, head temperature', 'first and last groove, measured', 'anything odd'].map(t => row(t, '')).join('\n')}
</table>
<p><small>side sha256 ${j.files.side.sha256}</small></p>
</body></html>
`;
}

// ---------------------------------------------------------------- the job

const HOME = path.join(os.homedir(), 'groove-jobs'), REPO = path.resolve(__dirname, '../..');
const version = () => { try { return execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0].split(' Copyright')[0]; } catch { return 'unknown'; } };

function make(job, { base = process.cwd(), out = null } = {}) {
  if (!job || typeof job !== 'object') throw new Refused(['The job is empty.']);
  job = JSON.parse(JSON.stringify(job)); job.options = job.options || {};
  if (job.options.settings != null) job.options.settings = loadSettings(job.options.settings, base);
  const m = loadMachine(job.machine, base), art = job.artwork && job.artwork.file && path.resolve(base, job.artwork.file);
  if (!art || !fs.existsSync(art)) throw new Refused([`The artwork file is missing${art ? ': ' + art : ''}.`]);
  const bytes = fs.readFileSync(art); let img;
  try { img = A.read(art); } catch (e) { throw new Refused([e.message]); }
  const g = k => m[k] && num(m[k].value) ? m[k].value : undefined, geo = { rOut: g('rOut'), rIn: g('rIn'), minPixels: MIN_PIXELS };
  if (!(geo.rOut > geo.rIn)) delete geo.rOut, delete geo.rIn; // settle() will refuse it
  let crop = null, first = null; const c = job.options.crop;
  if (c === 'auto') { first = A.check(img, geo); crop = first.suggestedCrop && first.suggestedCrop.crop; }
  else if (c && c !== 'none') { if (A.badCrop(img, c)) throw new Refused(['The crop is not a square inside the artwork. Give x, y and size as fractions of the short side, or "auto".']); crop = { x: c.x, y: c.y, size: c.size }; }
  const check = first && !crop ? first : A.check(img, { ...geo, crop, suggest: !first });
  const outside = dir => {
    const rel = path.relative(REPO, dir);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Refused([`${dir} is inside the website's folder, which is public. Choose a folder outside it.`]);
    if (fs.existsSync(dir)) throw new Refused([`${dir} already exists. Nothing is overwritten.`]);
    return dir;
  };
  let j = settle(job, m, img, check); // refuses before anything is written
  const parent = out ? path.dirname(outside(path.resolve(out))) : HOME; fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, '.making-')), draft = path.join(tmp, 'side.wav');
  try {
    const used = Object.assign({}, check.crop); let map, side, lowered = null;
    for (let i = 0; ; i++) {
      map = G.tone(A.cut(img, used), { style: j.o.style, contrast: j.o.contrast, invert: j.o.invert }); side = writeSide(draft, map, j);
      if (j.realPeak <= j.safe * 1.0001) break;
      const fits = Math.floor(j.safe / (j.realPeak / j.s.velocity) * 10 - 1e-6 - (i > 0)) / 10;
      if (!j.target || i > 3 || !(fits > 0)) throw new Refused([`The level asked for is ${j.s.velocity} cm/s peak, but at the edges of shapes the groove would reach ${j.realPeak.toFixed(1)}, over the safe level of ${j.safe.toFixed(1)}. Use ${fits} or less.`]);
      lowered = lowered || j.s.velocity; j = settle(job, m, img, check, fits);
    }
    if (lowered) j.warn.push(`The level was brought down from ${lowered} to ${j.s.velocity} cm/s peak, so that the edges of shapes stay under the safe level.`);
    const { s, o } = j; o.crop = check.crop;
    if (first && !crop) j.warn.push('No crop was clearly better than the plain centre square, so none was made.');
    const plain = A.centred(img); if (crop && ['x', 'y', 'size'].some(k => Math.abs(crop[k] - plain[k]) > 1e-9)) j.warn.push('The artwork has been cropped. The client must agree to the crop.');

    const { turnPeriods, starts, ...settings } = s, picture = sha(Buffer.from(map.data.buffer)); // the machine record holds the drift curve
    const code = { 'engine.js': sha(fs.readFileSync(path.join(__dirname, 'engine.js'))), 'artwork.js': sha(fs.readFileSync(path.join(__dirname, 'artwork.js'))), 'job.js': sha(fs.readFileSync(__filename)), 'make_test.js': sha(fs.readFileSync(path.join(__dirname, 'make_test.js'))) };
    const id = `${slug(job.title)}-${sha(JSON.stringify([job.client, job.title, o, settings, turnPeriods || null, j.lead, j.bits, picture, code['engine.js']])).slice(0, 8)}`;
    const dir = out ? path.resolve(out) : outside(path.join(HOME, id));
    const mark = o.kind === 'rehearsal' ? 'REHEARSAL-DO-NOT-CUT-' : o.kind === 'test' ? 'TEST-' : '', ext = (path.extname(art).toLowerCase().match(/^\.[a-z0-9]{1,5}$/) || ['.img'])[0];
    const names = { side: `${mark}${id}.wav`, tone: `${mark}${id}-level-tone.wav`, preview: `${id}-preview.png`, sheet: 'cut-sheet.html', artwork: 'artwork' + ext };
    const put = (k, b) => { fs.writeFileSync(path.join(tmp, names[k]), b); j.files[k] = { bytes: b.length, sha256: sha(b) }; };
    fs.renameSync(draft, path.join(tmp, names.side)); j.files = { side, tone: writeTone(path.join(tmp, names.tone), j) };
    put('preview', preview(map, j)); put('artwork', bytes); put('sheet', Buffer.from(sheet(job, m, j, id, names, check)));
    const record = {
      id, made: new Date().toISOString(), note: 'Untested until a disc has been cut and photographed.',
      request: { ...job, machine: undefined, artwork: { ...job.artwork, file: names.artwork }, options: o }, machine: m,
      settings: { ...settings, bits: j.bits, channels: j.channels, leadTurns: j.lead, leadSamples: j.leadSamples, needleDown: j.needleDown, toneDb: j.toneDb, realPeakVelocity: +j.realPeak.toFixed(2), filePeakDb: +j.filePeakDb.toFixed(2), minutes: +j.minutes.toFixed(3), expectedTwistDeg: j.twist },
      check, warnings: j.warn, files: Object.fromEntries(Object.entries(j.files).map(([k, v]) => [k, { name: names[k], ...v }])), pictureSha256: picture,
      tools: { ...code, node: process.version, ffmpeg: version() }
    };
    fs.writeFileSync(path.join(tmp, 'job.json'), JSON.stringify(record, null, 1) + '\n');
    fs.renameSync(tmp, dir);
    return { dir, record };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}

// the same job from its own folder. True only if the sound is the same, byte for byte.
function again(folder, out) {
  const old = readJson(path.join(folder, 'job.json')); if (!old.request || !old.files) throw new Refused([`${folder} is not a job folder.`]);
  const r = make({ ...old.request, machine: old.machine }, { base: path.resolve(folder), out }), n = r.record;
  const changed = Object.keys(n.tools).filter(k => n.tools[k] !== old.tools[k]);
  return { ...r, same: n.files.side.sha256 === old.files.side.sha256 && n.files.tone.sha256 === old.files.tone.sha256, changed };
}

module.exports = { make, again, Refused };

if (require.main === module) {
  const [cmd, a, b, ...more] = process.argv.slice(2), say = t => console.log(t);
  try {
    if (cmd === 'check' && a) for (const f of [a, b, ...more].filter(Boolean)) {
      const img = A.read(f), r = A.check(img, { minPixels: MIN_PIXELS }), z = r.suggestedCrop;
      say(`${path.basename(f)}: ${r.score} out of 90, ${r.verdict}. Try ${r.style}.`); r.reasons.forEach(t => say('  - ' + t));
      if (z) say(`  - A crop may help (${z.score} out of 90): ${JSON.stringify(z.crop)}. Compare both previews.`);
      if (Math.min(img.width, img.height) < MIN_PIXELS) say(`  - Too small to use: ${img.width} x ${img.height} pixels, needs ${MIN_PIXELS}.`);
    } else if (cmd === 'make' && a) {
      const r = make(readJson(a), { base: path.dirname(path.resolve(a)), out: b }), { settings: s, check: c } = r.record;
      say(`${r.dir}\n  ${r.record.request.options.kind}, ${r.record.request.options.style}: ${s.turns} turns, ${s.minutes.toFixed(1)} minutes. Cover: ${c.score} out of 90, ${c.verdict}.`); r.record.warnings.forEach(w => say('  - ' + w));
    } else if (cmd === 'again' && a && b) {
      const r = again(a, b); say(r.same ? 'The same, byte for byte.' : `NOT THE SAME. Changed since: ${r.changed.join(', ') || 'nothing we record'}.`); if (!r.same) process.exitCode = 1;
    } else { say(fs.readFileSync(__filename, 'utf8').match(/\/\*([\s\S]*?)\*\//)[1]); process.exitCode = 1; }
  } catch (e) { if (!(e instanceof Refused)) e = e.message ? e : new Error(String(e)); console.error(e.message); process.exitCode = 2; }
}
