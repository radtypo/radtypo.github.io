// node dsp.test.mjs : resampler, loudness meter, limiter, EQ, clip detector, ZIP64 layout on made-up signals.
import { Resampler } from '../resample.js';
import { LoudnessMeter, SongMeasure, SongRender, planGain, designEq, NEUTRAL, ClipDetector, HOP } from '../master.js';
import { ZipWriter, safeName, cueSheet } from '../export.js';
let bad = 0; const ok = (name, pass, info = '') => { console.log(pass ? 'ok  ' : 'FAIL', name, info); if (!pass) bad++; };
const sine = (f, rate, sec, a = 1) => Float32Array.from({ length: rate * sec }, (_, i) => a * Math.sin(2 * Math.PI * f * i / rate));
const rms = (x, a = 2000) => { let s = 0; for (let i = a; i < x.length - a; i++) s += x[i] ** 2; return 10 * Math.log10(s / (x.length - 2 * a) * 2 + 1e-20); };
function resample(x, a, b, ...p) { const r = new Resampler(a, b, ...p), o = []; for (let i = 0; i < x.length; i += 7001) o.push(...r.push(x.subarray(i, i + 7001))); o.push(...r.flush()); return Float32Array.from(o); }

for (const [a, b] of [[48000, 11025], [44100, 11025], [48000, 44100], [22050, 44100]]) {
  const p = b === 44100 ? [0.9, 1.1] : [], x = resample(sine(1000, a, 2), a, b, ...p), want = sine(1000, b, 2);
  let e = 0; for (let i = 500; i < x.length - 500; i++) e = Math.max(e, Math.abs(x[i] - want[i]));
  ok(`resample ${a}>${b}: 1 kHz in place`, x.length === want.length && e < 1e-3, `length ${x.length}, worst error ${e.toExponential(1)}`);
  if (b === 11025) ok('  7 kHz removed, not folded back', rms(resample(sine(7000, a, 2), a, b)) < -75, rms(resample(sine(7000, a, 2), a, b)).toFixed(0) + ' dB');
}
{ // BS.1770: 997 Hz at 0 dBFS in one channel reads -3.01 LUFS
  for (const r of [44100, 48000]) { const m = new LoudnessMeter(r, 1); m.push([sine(997, r, 10)]); ok(`loudness of a 0 dB sine at ${r}`, Math.abs(m.integrated() + 3.01) < 0.05, m.integrated().toFixed(2)); }
  const m = new LoudnessMeter(48000, 1), x = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(Math.PI / 2 * i + Math.PI / 4)); m.push([x]);
  ok('true peak between samples (fs/4 at 45 degrees, samples read -3)', Math.abs(m.truePeakDb()) < 0.3, m.truePeakDb().toFixed(2));
}
{ // Limiter against drums: a steady tone with loud, very short hits, quiet source
  const R = 44100, n = R * 40, x = sine(220, R, 40, 0.02), hits = [];
  let s = 1; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647 * 2 - 1;
  for (let h = 0.5; h < 39; h += 0.5) { const at = h * R | 0; hits.push(at); for (let i = 0; i < 1200; i++) x[at + i] += 0.3 * rnd() * Math.exp(-i / 200); }
  const m = new SongMeasure(R, 1, []); for (let i = 0; i < n; i += 30011) m.push([x.subarray(i, i + 30011)]);
  const p = planGain(m.finish(), { target: -17, maxLimitDb: 20 }), q = new SongRender(1, [], p.gain, n, 1, 1), l = new LoudnessMeter(R, 1), y = q.push([x]); l.push(y);
  ok('limited drums hit the target', Math.abs(l.integrated() + 17) < 0.3, l.integrated().toFixed(2) + ' LUFS, reduction up to ' + p.limiting.maxDb + ' dB');
  ok('and never pass the ceiling', l.truePeakDb() <= -1.2, l.truePeakDb().toFixed(2) + ' dBTP');
  let slew = 0; for (let k = 1; k < p.gain.length; k++) slew = Math.max(slew, Math.abs(20 * Math.log10(p.gain[k] / p.gain[k - 1])));
  ok('gain moves smoothly', slew < 4, `at most ${slew.toFixed(1)} dB per 1.5 ms`);
  const before = p.gain[Math.floor((hits[9] - 0.02 * R) / HOP)], after = p.gain[Math.floor((hits[9] + 0.4 * R) / HOP)];
  ok('and is back to normal before the next hit', Math.abs(20 * Math.log10(after / before)) < 0.5, (20 * Math.log10(after / before)).toFixed(2) + ' dB');
  const c = planGain(m.finish(), { target: -17, maxLimitDb: 3 });
  ok('gives up on loudness rather than crush it', c.capped && c.limiting.p95Db <= 3, `stops at ${c.predicted.toFixed(1)} LUFS`);
  const sil = new SongMeasure(R, 1, []); sil.push([new Float32Array(R * 3)]); ok('silence stays silent', planGain(sil.finish()).silent);
}
{
  const e = designEq(NEUTRAL.map((v, i) => v + (i < 4 ? 14 : 0)), 44100), g = e.bands.map(b => b.gainDb);
  ok('EQ is restrained', Math.max(...g.map(Math.abs)) <= 4.2 && g[1] < -2, g.join(' '));
  ok('EQ leaves a neutral recording alone', designEq(NEUTRAL, 44100).bands.every(b => Math.abs(b.gainDb) < 0.1));
}
{
  const c = (x) => { const d = new ClipDetector(48000); d.push([Float32Array.from(x)]); return d.report().verdict; };
  const loud = sine(110, 48000, 5, 0.96), hot = sine(110, 48000, 5, 1.6).map(v => Math.max(-1, Math.min(1, v)));
  ok('clip detector', c(loud) === 'none' && c(hot) === 'heavy', `loud but clean: ${c(loud)}, clipped: ${c(hot)}`);
}
ok('file names are safe', safeName('../a/b: "c"?') === 'a b c' && safeName('...') === 'untitled' && safeName('naïve') === 'naïve', safeName('../a/b: "c"?'));
ok('cue times', cueSheet({ file: 'g.m4a', tracks: [{ title: 'x', start: 3725.5 }] }).includes('INDEX 01 62:05:38'));
process.exit(bad ? 1 : 0);
