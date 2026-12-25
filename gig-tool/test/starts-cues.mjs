// The cues for every song of simulated gigs, with the true starts, for starts-fit.py.  GIG_WORK=... node test/starts-cues.mjs OUT_DIR s1 v300 w400 ...
import fs from 'node:fs'; import path from 'node:path'; import { WORK, features, manifest } from './lib.mjs'; import { identify } from '../ear/identify.js'; import { cues } from '../ear/starts.js'; import { describe } from '../ear/sound.js';
const [out, ...ids] = process.argv.slice(2), M = manifest(), ov = (s, t) => Math.max(0, Math.min(s.end, t.end) - Math.max(s.start, t.start)); fs.mkdirSync(out, { recursive: true });
for (const id of ids) {
  const T = JSON.parse(fs.readFileSync(path.join(WORK, 'sim', id + '.json'))).songs, un = new Set(T.filter(t => !t.has_ref).map(t => t.slug)), used = new Set(T.map(t => t.version));
  const refs = M.filter(m => !un.has(m.song) && !used.has(m.file) && m.kind === 'release').map(m => ({ song: m.song, feat: features(m.path) })), g = features(path.join(WORK, 'sim', id + '.m4a')), r = identify(g, refs, { limits: { starts: false } }), snd = describe(g), rows = [];
  r.songs.forEach((s, k) => {
    const t = T.reduce((b, t) => ov(s, t) > (b ? ov(s, b) : 0) ? t : b, null); if (!t || ov(s, t) < 0.3 * (t.end - t.start)) return; const c = cues(g, refs, r.align, snd, s, r.songs[k - 1]); if (!c?.length) return;
    const K = Object.keys(c[0]); rows.push({ id, slug: t.slug, band: 'sim', m: t.start, start: s.start, tags: t.tags || [], keys: K, cues: c.map(q => K.map(x => +q[x].toFixed(3))) });
  });
  fs.writeFileSync(path.join(out, `sim-${id}.json`), JSON.stringify(rows)); console.log(id, rows.length);
}
