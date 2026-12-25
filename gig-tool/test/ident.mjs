// Each demo, rehearsal and play-along against the finished recordings: does the right song come first?
import { features, manifest } from './lib.mjs'; import { align, KEYS } from '../ear/match.js';
const opt = JSON.parse(process.argv[2] || '{}'), M = manifest();
const refs = M.filter(m => m.kind === 'release').map(m => ({ song: m.song, feat: features(m.path) }));
const Q = M.filter(m => ['demo', 'rehearsal', 'play along'].includes(m.kind)); let r1 = 0, r3 = 0, t0 = Date.now(); const bad = [], own = [], other = [];
for (const q of Q) {
  const al = align(features(q.path), refs, {rots:KEYS,...opt});
  const s = Object.entries(al.tracks.reduce((a, t) => { const v = Math.max(...t.score) - (t.rot ? 20 : 0); a[t.song] = Math.max(a[t.song] ?? -9, v); return a; }, {})).sort((a, b) => b[1] - a[1]);
  const k = s.findIndex(x => x[0] === q.song); own.push(k ? 0 : s[0][1]); other.push(s.filter(x => x[0] !== q.song)[0][1]); if (!k) r1++; if (k < 3) r3++;
  if (k) bad.push(`${q.file.slice(6)}: rank ${k + 1} own ${s[k][1].toFixed(0)} top ${s[0][0]} ${s[0][1].toFixed(0)}`);
}
other.sort((a, b) => b - a); const at = i => own.filter(x => x > other[i]).length;   // right names kept when the limit lets i unknown songs through
console.log(JSON.stringify(opt), `kept@0false ${at(0)} @1 ${at(1)} @3 ${at(3)} | worst strangers ${other.slice(0, 4).map(Math.round)} | refs ${refs.length} queries ${Q.length} top1 ${r1} top3 ${r3} ${(Date.now() - t0) / 1000}s`); if (!process.env.Q) console.log(bad.join('\n'));
