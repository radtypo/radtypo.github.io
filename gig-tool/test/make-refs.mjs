// refs.json for the page: harmony numbers of released recordings only (never audio, never unreleased songs)
import fs from 'node:fs'; import { features, manifest } from './lib.mjs'; import { pack } from '../ear/pack.js';
const kinds = (process.argv[2] || 'release').split(',');
const rows = manifest().filter(m => kinds.includes(m.kind)).map(m => { const f = features(m.path); return { id: m.song, title: m.title, kind: m.kind, seconds: Math.round(f.n / 2), h: pack(f) }; });
fs.writeFileSync(new URL('../refs.json', import.meta.url), '[\n' + rows.map(r => JSON.stringify(r)).join(',\n') + '\n]\n'); console.log(rows.length, fs.statSync(new URL('../refs.json', import.meta.url)).size);
