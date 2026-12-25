// Start times on fake gigs. times.mjs '{"opt":{}}' v200 v201 ... ; EAR=other/identify.js to compare; V=1 lists misses, V=2 all
import fs from 'node:fs'; import path from 'node:path'; import { WORK, features, manifest } from './lib.mjs';
import crypto from 'node:crypto'; import { align, segment } from '../ear/match.js'; const { identify, settle } = await import(path.resolve(process.env.EAR || new URL('../ear/identify.js', import.meta.url).pathname));
const cfg = { opt: { bias: 1.6, jump: 30, smooth: 1, w: [0.75, 0.25] }, ...JSON.parse(process.argv[2] || '{}') }, M = manifest(), V = +process.env.V || 0;
const mv = crypto.createHash('md5').update(fs.readFileSync(new URL('../ear/match.js', import.meta.url)) + JSON.stringify(cfg.opt)).digest('hex').slice(0, 6);
const segs = (id, g, refs) => { const p = path.join(WORK, 'segs', id + '-' + mv + '.json'); if (!fs.existsSync(p)) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(segment(align(g, refs, cfg.opt)))); } return JSON.parse(fs.readFileSync(p)); };
const S = { gigs: 0, songs: 0, in5: 0, in10: 0, known: 0, k5: 0, unk: 0, u5: 0, named: 0, wrong: 0, split: 0, merge: 0, missed: 0, extra: 0, end10: 0 }, E = [];
for (const id of process.argv.slice(3)) {
  const J = JSON.parse(fs.readFileSync(path.join(WORK, 'sim', id + '.json'))), T = J.songs, un = new Set(T.filter(t => !t.has_ref).map(t => t.slug)), used = new Set(T.map(t => t.version));
  const refs = M.filter(m => !un.has(m.song) && !used.has(m.file) && m.kind === 'release').map(m => ({ song: m.song, feat: features(m.path) }));
  const g = features(path.join(WORK, 'sim', id + '.m4a')), r = (settle ? settle(g, refs, segs(id, g, refs), cfg.limits) : identify(g, refs, cfg)).songs, ov = (s, t) => Math.max(0, Math.min(s.end, t.end) - Math.max(s.start, t.start)); S.gigs++;
  if (V > 1) console.log('--', id, 'bed', J.bed, 'crowd', J.crowd);
  if (process.env.M) console.log(id, 'music', settle(g, refs, segs(id, g, refs), cfg.limits).stretches.map(m => m.a + '-' + m.b).join(' '));
  for (const t of T) {
    const len = t.end - t.start, on = r.filter(s => ov(s, t) > 15), s = r.reduce((b, s) => ov(s, t) > (b ? ov(b, t) : 0) ? s : b, null), first = on[0] || s, e = first ? first.start - t.start : -999;
    S.songs++; E.push(Math.abs(e)); S.in5 += Math.abs(e) <= 5; S.in10 += Math.abs(e) <= 10; S[t.has_ref ? 'known' : 'unk']++; S[t.has_ref ? 'k5' : 'u5'] += Math.abs(e) <= 5; S.named += !!(t.has_ref && s?.song === t.slug); S.wrong += !!(s?.song && s.song !== t.slug);
    if (!s || ov(s, t) < 0.3 * len) S.missed++; if (on.length > 1) S.split += on.length - 1; if (s && Math.abs(s.end - t.end) <= 10) S.end10++;
    if (V > 1 || (V && (Math.abs(e) > 5 || on.length > 1))) console.log(id, (t.start / 60).toFixed(2).padStart(6), t.has_ref ? 'known ' : 'UNKNWN', t.slug.slice(0, 20).padEnd(21), `err ${e.toFixed(1)}`.padEnd(11), `end ${s ? (s.end - t.end).toFixed(1) : '-'}`.padEnd(10), on.map(s => `${s.guess ? (s.sure ? '' : '?') + s.guess.slice(0, 12) + ' s' + s.score + '/' + s.margin : '-'}[${s.start.toFixed(0)}-${s.end.toFixed(0)}${s.matched ? ' m' + s.matched.map(Math.round) + ' r' + s.ref.map(Math.round) : ''}]`).join(' '), t.version.split('__')[1], (t.tags || []).join(','), 'gap', t.gap, '| true', t.start.toFixed(0), t.end.toFixed(0));
  }
  for (const s of r) { const c = T.filter(t => ov(s, t) > 0.4 * (t.end - t.start)); if (c.length > 1) S.merge += c.length - 1; if (!T.some(t => ov(s, t) > 0.3 * (s.end - s.start))) { S.extra++; if (V) console.log(id, 'EXTRA', s.guess, s.sure, s.start, s.end, J.events[0][0]); } }
}
E.sort((a, b) => a - b); console.log(`in5 ${(100 * S.in5 / S.songs).toFixed(0)}% in10 ${(100 * S.in10 / S.songs).toFixed(0)}% known ${S.k5}/${S.known} unknown ${S.u5}/${S.unk} median ${E[E.length >> 1].toFixed(1)}`, JSON.stringify(S));
