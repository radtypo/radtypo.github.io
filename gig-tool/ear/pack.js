// Song references travel as one byte a number, a line of JSON per song: h is harmony, l is loudness.
import { DIM } from './features.js';
const put = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const get = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export function pack({ n, f, level }) {
  let hi = 1e-9; for (const v of f) if (v > hi) hi = v;
  return { h: put(Uint8Array.from({ length: n * DIM }, (_, i) => Math.round(Math.sqrt(f[i] / hi) * 255))), l: put(Uint8Array.from({ length: n }, (_, i) => Math.max(0, Math.min(255, Math.round((level[i] + 90) * 2.55))))) };
}
export function unpack({ h, l }) {
  const f = Float32Array.from(get(h), v => (v / 255) ** 2), n = f.length / DIM;
  return { n, f, level: l ? Float32Array.from(get(l), v => v / 2.55 - 90) : new Float32Array(n) };   // no loudness: treated as even
}
