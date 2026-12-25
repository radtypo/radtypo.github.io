// Predict the keeper's recordings and hand them to its scorer. A sealed gig is only ever scored as part of the whole set.
// node test/sealed.mjs OUT_DIR gig...   then   python3 KEEPER/score.py dev|sealed OUT_DIR
import fs from 'node:fs'; import path from 'node:path'; import { features } from './lib.mjs'; import { identify } from '../ear/identify.js';
const K = process.env.KEEPER || '/tmp/claude-0/s/531744531437/scratchpad/keeper', [out, ...ids] = process.argv.slice(2), index = JSON.parse(fs.readFileSync(path.join(K, 'gigs/index.json'))), cfg = JSON.parse(process.env.CFG || '{}');
fs.mkdirSync(out, { recursive: true });
for (const id of ids) {
  const x = (index.gigs || index)[id] ?? index.find?.(g => g.id === id || g.gig === id), band = x.band || x, dir = path.join(K, 'refs', band), refs = [], seen = new Set();
  for (const f of fs.readdirSync(dir).sort()) { const song = f.replace(/(__|_|\.).*$/, ''); if (seen.has(song) && !process.env.ALL) continue; seen.add(song); refs.push({ song, feat: features(path.join(dir, f)) }); }
  const f = fs.readdirSync(path.join(K, 'gigs')).find(f => f.startsWith(id + '.')), t0 = Date.now(), r = identify(features(path.join(K, 'gigs', f)), refs, cfg);
  fs.writeFileSync(path.join(out, id + '.json'), JSON.stringify({ songs: r.songs.map(s => ({ slug: s.song, start: s.start, end: s.end, check: s.check, chance: s.chance })) })); console.log(id, refs.length, 'songs taught', Date.now() - t0, 'ms');
}
