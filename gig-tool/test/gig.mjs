// Run gigs through the ear. Usage: gig.mjs '{"opt":{},"limits":{}}' s1 s2 ...   (V=1 prints each song)
import fs from 'node:fs'; import path from 'node:path'; import { WORK, features, manifest } from './lib.mjs'; import { identify } from '../ear/identify.js';
const cfg = JSON.parse(process.argv[2] || '{}'), M = manifest(); const tot = { songs: 0, known: 0, right: 0, unsure: 0, wrong: 0, falseUnknown: 0, extra: 0, in5: 0, errs: [] };
for (const id of process.argv.slice(3)) {
  const T = JSON.parse(fs.readFileSync(path.join(WORK, 'sim', id + '.json'))).songs, un = new Set(T.filter(t => !t.has_ref).map(t => t.slug)), used = new Set(T.map(t => t.version));
  const refs = M.filter(m => !un.has(m.song) && !used.has(m.file) && (m.kind === 'release' || (cfg.multi && ['demo','rehearsal'].includes(m.kind)))).map(m => ({ song: m.song, feat: features(m.path) }));
  const t0 = Date.now(), r = identify(features(path.join(WORK, 'sim', id + '.m4a')), refs, cfg); tot.ms = (tot.ms || 0) + Date.now() - t0;
  const hit = new Set();
  for (const t of T) {
    const ov = s => Math.max(0, Math.min(s.end, t.end) - Math.max(s.start, t.start)), s = r.songs.reduce((b, s) => ov(s) > (b ? ov(b) : 0) ? s : b, null); tot.songs++; if (s) hit.add(s);
    const name = s?.song ?? null; if (t.has_ref) { tot.known++; if (name === t.slug) tot.right++; else if (name) tot.wrong++; else tot.unsure++; } else if (name) tot.falseUnknown++;
    const e = s ? s.start - t.start : 99; tot.errs.push(e); if (Math.abs(e) <= 5) tot.in5++;
    if (process.env.V) console.log(id, (name === t.slug ? 'ok  ' : name ? 'BAD ' : t.has_ref ? '?   ' : 'ok? ') + t.slug.slice(0, 24).padEnd(25), `err ${e.toFixed(1)}`.padEnd(11), s ? `${s.guess?.slice(0, 20)} score ${s.score} margin ${s.margin} ref ${s.ref} vs ${s.others[0]}` : '-', path.basename(t.version || '').split('__')[1]);
  }
  for (const s of r.songs) if (!hit.has(s) && s.song) { tot.extra++; if (process.env.V) console.log(id, 'EXTRA', s.song, s.start, s.end, s.score, s.margin); }
}
const e = tot.errs.map(Math.abs).sort((a, b) => a - b); delete tot.errs; console.log(JSON.stringify(cfg), JSON.stringify(tot), 'median start err', e[e.length >> 1]?.toFixed(1));
