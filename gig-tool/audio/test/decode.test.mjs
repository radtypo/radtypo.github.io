// node decode.test.mjs INPUT_DIR [name...] : pieces against ffmpeg's decode of the whole file.
import { readdirSync } from 'node:fs';
import { openRecording } from '../decode.js';
import { blob, ffDecode, probe, f32, compare } from './lib.mjs';
const dir = process.argv[2], only = process.argv.slice(3);
let bad = 0;
for (const f of readdirSync(dir).filter(f => !f.endsWith('.f32') && f !== 'src.wav' && (!only.length || only.includes(f)))) {
  try {
    const warn = [], rec = await openRecording(await blob(`${dir}/${f}`), { decodeBytes: ffDecode, onWarning: w => warn.push(w.code + ' ' + w.message) });
    const ref = f32(`${dir}/${f}.f32`), p = probe(`${dir}/${f}`), ch = p.channels, D = rec.duration;
    let worst = { offset: 0, db: -999 };
    for (const [a, b] of [[0, 1], [10.123, 14], [38, 42.5], [79, 81], [95, 125], [D - 2, D + 5]]) {
      if (b > D + 6) continue;
      const x = await rec.read(a, b), s = Math.round(a * rec.sampleRate);
      for (let c = 0; c < ch; c++) { const r = compare(x[c], ref, ch, c, s); if (Math.abs(r.offset) > Math.abs(worst.offset) || r.db > worst.db) worst = { ...r, at: a }; }
    }
    const ok = worst.offset === 0 && worst.db < (f === 'aac_frag.mp4' ? -25 : -55); if (!ok) bad++;
    console.log(ok ? 'ok  ' : 'FAIL', f.padEnd(22), rec.container, rec.codec, rec.sampleRate, rec.channels, `len ${rec.length} ffmpeg ${ref.length / ch}`, `offset ${worst.offset} err ${worst.db.toFixed(1)} dB`, rec.recordedAt?.toISOString() || '', worst.offset || !ok ? 'at ' + worst.at : '', warn.join('; '));
  } catch (e) { bad++; console.log('FAIL', f, e.message, e.cause?.message || '', e.stack.split('\n')[1]); }
}
process.exit(bad ? 1 : 0);
