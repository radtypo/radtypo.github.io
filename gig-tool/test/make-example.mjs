import fs from 'node:fs'; import { features } from './lib.mjs'; import { identify } from '../ear/identify.js'; import { unpack } from '../ear/pack.js';
const here = f => new URL('../' + f, import.meta.url), refs = JSON.parse(fs.readFileSync(here('refs.json'))).map(r => ({ song: r.id, feat: unpack(r) }));
const cfg = JSON.parse(process.argv[2] || '{}');
const r = identify(features(here('example.mp3').pathname), refs, cfg); fs.writeFileSync(here('example.json'), JSON.stringify({ name: 'example gig', duration: r.duration, songs: r.songs })); console.log(r.songs.map(s => `${s.song} (${s.guess}) ${s.start}-${s.end}`).join('\n'));
