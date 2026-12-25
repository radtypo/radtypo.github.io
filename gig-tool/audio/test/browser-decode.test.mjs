// node browser-decode.test.mjs INPUT_DIR [name...] : the real browser decoder against ffmpeg, and WebCodecs too.
import { readdirSync } from 'node:fs';
import { open } from './browser.mjs';
import { probe, f32, compare } from './lib.mjs';
const dir = process.argv[2], only = process.argv.slice(3), b = await open();
console.log('browser', await b.page.evaluate(() => navigator.userAgent.match(/Chrome\/\S+/)[0]));
let bad = 0;
for (const f of readdirSync(dir).filter(f => !f.endsWith('.f32') && f !== 'src.wav' && (!only.length || only.includes(f)))) for (const wc of /aac_mono|aac_st|opus.webm/.test(f) ? [false, true] : [false]) {
  await b.page.setInputFiles('#file', `${dir}/${f}`);
  const ref = f32(`${dir}/${f}.f32`), ch = probe(`${dir}/${f}`).channels;
  const r = await b.page.evaluate(async wc => {
    try {
      const warn = [], rec = await openRecording(document.getElementById('file').files[0], { onWarning: w => warn.push(w.code) });
      if (wc) rec.useWebCodecs = true;
      const out = [], b64 = x => { const u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
      for (const [s, e] of [[0, 1], [10.123, 12], [39, 42], [79, 81], [rec.duration - 1, rec.duration]]) if (e <= rec.duration) out.push([Math.round(s * rec.sampleRate), (await rec.read(s, e)).map(b64)]);
      return { out, warn, rate: rec.sampleRate, name: `${rec.container} ${rec.codec}` };
    } catch (e) { return { error: e.message + (e.cause ? ' / ' + e.cause.message : '') }; }
  }, wc);
  if (r.error) { bad++; console.log('FAIL', f, wc ? 'webcodecs' : '', r.error); continue; }
  let w = { offset: 0, db: -999 };
  for (const [s, chans] of r.out) chans.forEach((x, c) => { const raw = Buffer.from(x, 'base64'), y = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), z = compare(y, ref, ch, c, s); if (Math.abs(z.offset) > Math.abs(w.offset) || z.db > w.db) w = { ...z, at: s / r.rate }; });
  const ok = w.offset === 0 && w.db < (f === 'aac_frag.mp4' ? -25 : -55); if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', f.padEnd(20), r.name.padEnd(11), wc ? 'WebCodecs ' : 'decodeAudio', `offset ${w.offset}, error ${w.db.toFixed(0)} dB`, ok ? '' : 'at ' + w.at, r.warn.join());
}
await b.close(); process.exit(bad ? 1 : 0);
