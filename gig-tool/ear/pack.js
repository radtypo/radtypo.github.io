// Song references travel as one byte a number, a line of JSON per song.
import { DIM } from './features.js';
export function pack({ n, f }) { let hi = 0; for (const v of f) if (v > hi) hi = v; const b = new Uint8Array(n * DIM); for (let i = 0; i < b.length; i++) b[i] = Math.round(Math.sqrt(f[i] / hi) * 255); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }
export function unpack(s) { const b = atob(s), f = new Float32Array(b.length); for (let i = 0; i < f.length; i++) f[i] = (b.charCodeAt(i) / 255) ** 2; return { n: f.length / DIM, f }; }
