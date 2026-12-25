// The cues, the sound's beat and the true start for every song of simulated gigs, for doubt-fit.py.  GIG_WORK=... node test/doubt-cues.mjs OUT_DIR fit1 test1 s101 ...
import fs from 'node:fs'; import path from 'node:path'; import { WORK, features, manifest } from './lib.mjs'; import { identify } from '../ear/identify.js'; import { cues } from '../ear/starts.js'; import { describe } from '../ear/sound.js'; import { LOOKS } from '../ear/features.js';
const [out, ...ids] = process.argv.slice(2), M = manifest(), ov = (s, t) => Math.max(0, Math.min(s.end, t.end) - Math.max(s.start, t.start)), r2 = v => Array.from(v, x => +x.toFixed(2)); fs.mkdirSync(out, { recursive: true });
for (const id of ids) {
  const T = JSON.parse(fs.readFileSync(path.join(WORK, 'sim', id + '.json'))).songs, un = new Set(T.filter(t => !t.has_ref).map(t => t.slug)), used = new Set(T.map(t => t.version));
  const refs = M.filter(m => !un.has(m.song) && !used.has(m.file) && m.kind === 'release').map(m => ({ song: m.song, feat: features(m.path) })), g = features(path.join(WORK, 'sim', id + '.m4a')), r = identify(g, refs, { limits: { starts: false } }), snd = describe(g), rows = [];
  r.songs.forEach((s, k) => {
    const t = T.reduce((b, t) => ov(s, t) > (b ? ov(s, b) : 0) ? t : b, null); if (!t || ov(s, t) < 0.3 * (t.end - t.start)) return; const c = cues(g, refs, r.align, snd, s, r.songs[k - 1]); if (!c?.length) return;
    const K = Object.keys(c[0]), under = s.sure && s.matched ? s.matched[0] : s.start + 20, a = Math.max(0, Math.round((c[0].t - 20) * 2)), b = Math.min(g.n, Math.round((under + 70) * 2)), x = Math.round(a / 2 * LOOKS), y = Math.min(g.beat.length / 3, Math.round(b / 2 * LOOKS));
    rows.push({ id, slug: t.slug, m: t.start, under, tags: t.tags || [], keys: K, cues: c.map(q => K.map(x => +q[x].toFixed(3))), a, n: b - a, beat: r2(g.beat.subarray(x * 3, y * 3)), like: { a: c.a, v: r2(c.like) } });
  });
  fs.writeFileSync(path.join(out, id + '.json'), JSON.stringify(rows)); console.log(id, rows.length);
}
