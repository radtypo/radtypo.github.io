// Song references travel as one byte a number, a line of JSON per song: v2 is harmony (signed), l is loudness.
import { DIM } from './features.js';
const put = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const get = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export function pack({ n, f, level }) {
  let hi = 1e-9; for (const v of f) hi = Math.max(hi, Math.abs(v));
  return { v2: put(Uint8Array.from({ length: n * DIM }, (_, i) => 128 + Math.round(f[i] / hi * 127))), l: put(Uint8Array.from({ length: n }, (_, i) => Math.max(0, Math.min(255, Math.round((level[i] + 90) * 2.55))))) };
}
export function unpack({ v2, l }) {
  if (!v2) throw Error('This recording was learned by an older version: please add it again.');
  const f = Float32Array.from(get(v2), v => (v - 128) / 127), n = f.length / DIM;
  return { n, f, level: l ? Float32Array.from(get(l), v => v / 2.55 - 90) : new Float32Array(n) };   // no loudness: treated as even
}
