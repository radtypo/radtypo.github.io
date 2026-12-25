/* groove picture: read a cover, and guess how readable it will be as a disc picture.
   The guess is a rule of thumb: no disc has been cut, so nobody knows yet how well it predicts. Used by job.js. */
'use strict';
const { execFileSync } = require('child_process'), zlib = require('zlib'), G = require('./engine.js');

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

// ffmpeg -> {width, height, data (rgba), transparent}; see-through parts become white
function read(file) {
  let b;
  try { b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-pix_fmt', 'rgba', '-c:v', 'pam', '-f', 'image2pipe', '-'], { maxBuffer: 2 ** 31 - 1, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { throw new Error(e.code === 'ENOENT' ? 'ffmpeg is not installed.' : `The artwork can't be read as a picture: ${file}`); }
  const end = b.indexOf('ENDHDR\n'), head = b.toString('latin1', 0, Math.max(0, end)), num = k => +(head.match(new RegExp(`${k} (\\d+)`)) || [])[1];
  const width = num('WIDTH'), height = num('HEIGHT'), data = new Uint8Array(b.subarray(end + 7));
  if (end < 0 || num('DEPTH') !== 4 || data.length !== width * height * 4) throw new Error(`The artwork can't be read as a picture: ${file}`);
  let transparent = false;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) {
    transparent = true; const a = data[i] / 255;
    for (let k = i - 3; k < i; k++) data[k] = data[k] * a + 255 * (1 - a);
    data[i] = 255;
  }
  return { width, height, data, transparent };
}

/* A crop is a square: x, y (its top left corner) and size, all as fractions of the picture's short side.
   {x:0, y:0, size:1} is the whole of a square cover. */
const centred = img => { const s = Math.min(img.width, img.height); return { x: (img.width - s) / 2 / s, y: (img.height - s) / 2 / s, size: 1 }; };
function badCrop(img, c) {
  const s = Math.min(img.width, img.height), e = 1e-6;
  return !c || ![c.x, c.y, c.size].every(Number.isFinite) || c.size <= 0 || c.x < -e || c.y < -e || c.x + c.size > img.width / s + e || c.y + c.size > img.height / s + e;
}
function cut(img, c) {
  const s = Math.min(img.width, img.height), n = Math.round(c.size * s);
  const x = clamp(Math.round(c.x * s), 0, img.width - n), y = clamp(Math.round(c.y * s), 0, img.height - n), d = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) { const a = 4 * ((y + j) * img.width + x); d.set(img.data.subarray(a, a + 4 * n), 4 * j * n); }
  return { width: n, height: n, data: d };
}

// box-averaged planes, W x H with a short side of n: lightness and two colour differences, 0..1
function planes(img, n) {
  const s = Math.min(img.width, img.height) / n, W = Math.round(img.width / s), H = Math.round(img.height / s), l = new Float32Array(W * H), u = new Float32Array(W * H), v = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.min(img.width - 1, Math.floor(x * s)), x1 = Math.min(img.width, Math.max(x0 + 1, Math.floor((x + 1) * s)));
    const y0 = Math.min(img.height - 1, Math.floor(y * s)), y1 = Math.min(img.height, Math.max(y0 + 1, Math.floor((y + 1) * s)));
    let r = 0, g = 0, b = 0, c = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = 4 * (j * img.width + i); r += img.data[k]; g += img.data[k + 1]; b += img.data[k + 2]; c++; }
    c *= 255; r /= c; g /= c; b /= c; const p = y * W + x; l[p] = .2126 * r + .7152 * g + .0722 * b; u[p] = r - l[p]; v[p] = b - l[p];
  }
  return { W, H, l, u, v };
}
function blur(g, W, H, s) {
  const r = Math.ceil(s * 2.5), k = []; let sum = 0;
  for (let i = -r; i <= r; i++) { const w = Math.exp(-i * i / 2 / s / s); k.push(w); sum += w; }
  const pass = (a, dx, dy) => { const o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let t = 0; for (let i = -r; i <= r; i++) t += k[i + r] * a[clamp(y + i * dy, 0, H - 1) * W + clamp(x + i * dx, 0, W - 1)]; o[y * W + x] = t / sum; } return o; };
  return pass(pass(g, 1, 0), 0, 1);
}

const N = 256; // working size: one step is 1.14 mm on a 12 inch side
function analyse(img) {
  const p = planes(img, N), { W, H } = p, b = (g, s) => blur(g, W, H, s);
  const l1 = b(p.l, .7), l4 = b(p.l, 3.5), l12 = b(p.l, 16), u4 = b(p.u, 3.5), v4 = b(p.v, 3.5), u12 = b(p.u, 16), v12 = b(p.v, 16);
  // where the eye goes: anything that stands out from its surroundings, in lightness or in colour
  const eye = l4.map((v, i) => Math.abs(v - l12[i]) + .5 * Math.hypot(u4[i] - u12[i], v4[i] - v12[i]));
  return { img, W, H, l: l1, coarse: l4, u: u4, v: v4, eye };
}

function measure(A, crop, geo, skip = 1) {
  const { W, H } = A, half = crop.size * N / 2, cx = crop.x * N + half, cy = crop.y * N + half, hole = geo.rIn / geo.rOut;
  let all = 0, ring = 0, centre = 0, corner = 0, n = 0; const S = { l: [0, 0], c: [0, 0], u: [0, 0], v: [0, 0], d: 0 }, tones = []; // skip: look at every 2nd or 3rd point, for speed
  for (let y = 0; y < H; y += skip) for (let x = 0; x < W; x += skip) {
    const i = y * W + x, dx = (x + .5 - cx) / half, dy = (y + .5 - cy) / half, r = Math.hypot(dx, dy), e = A.eye[i];
    all += e;
    if (r > 1) { if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) corner += e; continue; }
    if (r < hole) { centre += e; continue; }
    ring += e; n++; tones.push(A.coarse[i]);
    for (const [k, q] of [['l', A.l], ['c', A.coarse], ['u', A.u], ['v', A.v]]) { S[k][0] += q[i]; S[k][1] += q[i] * q[i]; }
    S.d += (A.l[i] - A.coarse[i]) ** 2;
  }
  const sd = k => Math.sqrt(Math.max(0, S[k][1] / n - (S[k][0] / n) ** 2)), q = Float32Array.from(tones).sort();
  return { kept: all ? ring / all : 0, centre: all ? centre / all : 0, corner: all ? corner / all : 0, light: sd('c'), colour: Math.hypot(sd('u'), sd('v')),
    fine: Math.sqrt(S.d / n), range: q.length ? q[Math.floor(q.length * .98)] - q[Math.floor(q.length * .02)] : 0 };
}

// how much of the cover is left in three flat levels, 0..1 (0.88 splits our 21 covers about where the eye does)
function boldFit(img, crop) {
  const m = G.tone(cut(img, crop), { size: N, style: 'bold', invert: false }), f = G.tone(cut(img, crop), { size: N, style: 'fine', invert: false });
  let a = 0, b = 0, aa = 0, bb = 0, ab = 0, n = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const r = Math.hypot(x + .5 - N / 2, y + .5 - N / 2) / N * 2; if (r > 1 || r < .41) continue; const p = m.data[y * N + x], q = f.data[y * N + x]; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; n++; }
  return (ab / n - a * b / n / n) / Math.sqrt(((aa / n - (a / n) ** 2) * (bb / n - (b / n) ** 2)) || 1);
}

/* Points off 90 (never 100: a third of every cover is lost whatever it is). The weights are our judgement, set by
   looking at 21 covers, not at discs. Replace them once real discs have been photographed. */
function points(m) {
  const shape = m.light ** 2 / (m.light ** 2 + m.fine ** 2 + 1e-9);
  const off = { edges: 30 * clamp((.72 - m.kept) / .22), centre: 20 * clamp((m.centre - .05) / .2), contrast: 35 * clamp((.18 - m.light) / .15), texture: 25 * clamp((.9 - shape) / .5) };
  return { score: Math.round(clamp(90 - off.edges - off.centre - off.contrast - off.texture, 0, 90)), off, shape };
}

function bestCrop(A, geo, minPixels) {
  const short = Math.min(A.img.width, A.img.height), start = centred(A.img), base = points(measure(A, start, geo, 3)).score;
  let best = null;
  for (const size of [1, .92, .84, .76, .68]) {
    if (Math.round(size * short) < minPixels) continue;
    const X = A.W / N - size, Y = A.H / N - size, nx = Math.ceil(X / .06), ny = Math.ceil(Y / .06);
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const c = { x: nx ? X * i / nx : 0, y: ny ? Y * j / ny : 0, size }, s = points(measure(A, c, geo, 3)).score, rank = s - 25 * (1 - size);
      if (!best || rank > best.rank) best = { crop: c, score: s, rank };
    }
  }
  if (!best || best.score < base + 8 || best.rank <= base) return null; // not worth touching someone's artwork for less
  const r = v => +v.toFixed(3); // rounding must not push it over the edge
  const crop = { x: Math.floor(best.crop.x * 1000) / 1000, y: Math.floor(best.crop.y * 1000) / 1000, size: r(best.crop.size) };
  return { crop, score: points(measure(A, crop, geo)).score };
}

/* The artwork check. geo: {rOut, rIn} in mm. Returns a score out of 90, reasons, and what to do about it. */
function check(img, { rOut = G.DEFAULTS.rOut, rIn = G.DEFAULTS.rIn, crop = null, minPixels = 512, suggest = true } = {}) {
  const A = analyse(img), geo = { rOut, rIn }, c = crop || centred(img), m = measure(A, c, geo), p = points(m), b = boldFit(img, c), mm = 2 * rOut / N, why = [];
  const pc = v => Math.round(v * 100) + '%';
  why.push(`The label and run-out cover the middle ${Math.round(rIn / 5)} cm. Look at the preview: a face or title there is gone.`);
  if (m.centre >= .17) why.push(`Much of what stands out (${pc(m.centre)}) is in that middle part.`);
  if (m.corner > .2) why.push(`${pc(m.corner)} of what stands out is in the corners, which a round picture loses.`);
  if (p.off.contrast >= 24) why.push('Low contrast: the big shapes are nearly the same lightness.');
  else if (p.off.contrast >= 8) why.push('Fairly low contrast between the big shapes.');
  if (m.colour > 2 * m.light) why.push('It relies on colour. The disc only shows light and dark, so different colours of the same lightness will merge.');
  if (p.off.texture >= 10) why.push(`Mostly fine texture rather than big shapes: anything under about ${Math.round(3.5 * mm)} mm may turn to grey.`);
  if (m.fine >= .065) why.push(`A lot of small, sharp detail. Any lettering under about ${Math.round(.03 * 2 * rOut)} mm tall on the disc will probably not be readable.`);
  // bold: three flat levels, nearest to what others have shown on a real disc. Fine only if bold would break up.
  const style = b >= .88 ? 'bold' : 'fine';
  why.push(style === 'bold' ? 'Its big shapes survive as three flat levels, so start with bold.' : 'Three flat levels would lose too much of it, so it needs fine, and that needs a well measured machine.');
  const better = suggest ? bestCrop(A, geo, minPixels) : null;
  return { score: p.score, verdict: p.score >= 70 ? 'good, if the middle can go' : p.score >= 50 ? 'worth a test' : 'poor', style, reasons: why, crop: c, suggestedCrop: better, measures: Object.fromEntries(Object.entries({ ...m, shape: p.shape, bold: b }).map(([k, v]) => [k, +v.toFixed(3)])) };
}

// minimal PNG writer, 8-bit grey
function png(w, h, grey) {
  const raw = Buffer.alloc(h * (w + 1)); for (let y = 0; y < h; y++) raw.set(grey.subarray(y * w, y * w + w), y * (w + 1) + 1);
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { read, cut, centred, badCrop, check, png };
