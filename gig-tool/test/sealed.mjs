// Predict a sealed recording and hand it to the keeper's scorer, which prints totals only.
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { features } from './lib.mjs'; import { identify } from '../ear/identify.js';
const K = process.env.KEEPER || '/tmp/claude-0/s/531744531437/scratchpad/keeper', cfg = JSON.parse(process.argv[2] || '{}');
for (const id of process.argv.slice(3)) {
  const refs = []; for (const b of fs.readdirSync(path.join(K, 'refs'))) for (const f of fs.readdirSync(path.join(K, 'refs', b))) refs.push({ song: f.replace(/\.\w+$/, ''), feat: features(path.join(K, 'refs', b, f)) });
  const r = identify(features(path.join(K, 'gigs', id + '.wav')), refs, cfg), p = path.join(K, `pred-${id}.json`);
  fs.writeFileSync(p, JSON.stringify({ songs: r.songs.map(s => ({ slug: s.song, start: s.start, end: s.end })) }));
  console.log(id, spawnSync('python3', [path.join(K, 'score.py'), id, p]).stdout + '');
}
