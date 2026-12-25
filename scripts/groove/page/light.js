/* groove light: what a camera straight above the spindle would see of a cut side. SIMULATED, never a result.
   A compact port of scripts/groove/optics.py; tests/light.test.js holds the two together. No dependencies.

   GrooveLight.shade({ N, mmPerPx, spec, levelAt }, options) -> Uint8ClampedArray, RGBA, N x N, disc centred
     spec     rOut, rIn, rpm, lpi (an engine.js plan will do)
     levelAt  (rMm, aTurns) -> 0..1, or a Float32Array with one level per pixel, row by row.
              1 = the loudest hiss (the engine's gain, floor included). aTurns runs anticlockwise from 12 o'clock.
     options  light 'torch' | 'desk' | 'window', lampAngleDeg (where the lamp stands, anticlockwise from 12 o'clock),
              height (camera and torch above the disc, mm), lampHeight (desk lamp or window above the disc, mm),
              velocity (cm/s peak at level 1), mode 'lateral' | 'vertical', envelope 'constant' | 'noise',
              roughDeg (0.4 to 0.8 fits two photos of real discs), material 'black' | 'clear' | 'red'

   How: the groove is two flat walls at 45 degrees and rounded edges. Hiss tips every surface along the groove by
   velocity / groove speed. For each radius, angle and level the light reaching the lens is averaged over the
   hiss, once, into a table; each pixel then only looks itself up. */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.GrooveLight = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TAU = 2 * Math.PI, rad = d => d * Math.PI / 180, { sqrt, exp, abs, min, max, cos, sin } = Math;
  const MATERIAL = { black: { n: 1.5, body: [.012, .012, .013] }, clear: { n: 1.585, body: [.02, .02, .02] }, red: { n: 1.55, body: [.22, .012, .03] } };
  const GROOVE = { width: .065, round: .004, land: rad(.1) };       // mm across the top, mm radius of bottom and shoulders, land roughness
  const APERTURE = 2, ROOM = .03;                                    // lens opening mm; room light as a share of the lamp's

  // lamps as [towards-lamp mm, sideways mm, height mm, soft radius mm, power]; angle 0 is the lamp's own direction
  function setup(o) {
    const light = o.light || 'torch', H = o.height || (light === 'torch' ? 650 : 500), z = o.lampHeight;
    if (light === 'torch') return { light, H, lamps: [[13, 0, H, 2, 1]] };
    if (light === 'desk') return { light, H, lamps: [[700, 0, z || 400, 25, 1]] };
    // window or softbox: 40 cm wide, half a metre to the side, split into small lamps facing the spindle
    const h = z || 500, d = Math.hypot(500, h), lamps = [], k = 4;
    for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) if (i * i + j * j <= k * k) lamps.push([500 + 200 * i / k * h / d, 200 * j / k, h - 200 * i / k * 500 / d, 200 / k, 0]);
    lamps.forEach(l => l[4] = 1 / lamps.length); return { light, H, lamps };
  }

  // Fresnel: share of light mirrored, for the two polarisations
  function fresnel(c, n, out) { const g = sqrt(n * n - 1 + c * c), s = (c - g) / (c + g), p = (n * n * c - g) / (n * n * c + g); out[0] = s * s; out[1] = p * p; }

  // the hiss as a few velocities (-1..1) and how often each occurs
  function hissSteps(envelope, count) {
    const v = [], w = [];
    if (envelope === 'noise') { // Gaussian, softly limited at 2.5 sigma, as in the engine
      const top = Math.tanh(1.2 * 1.95); let sum = 0;
      for (let i = 0; i < count; i++) { const x = (i + .5) / count * 8 - 4, p = exp(-x * x / 2); v.push(min(1, max(-1, Math.tanh(x / 2.5 * 1.2) / top))); w.push(p); sum += p; }
      return { v, w: w.map(p => p / sum) };
    }
    for (let i = 0; i < count; i++) { v.push(cos((i + .5) / count * Math.PI)); w.push(1 / count); }
    return { v, w };
  }

  // light from the groove at radius r, angle t (radians from the lamp) towards the lens, hiss of peak speed `peak` mm/s
  const f = [0, 0], f2 = [0, 0];
  function groove(r, t, peak, c, hiss) {
    const { H, lamps, s0, n, pitch, om, vertical } = c, dv = Math.hypot(r, H), vr = -r / dv, vz = H / dv, ct = cos(t), st = sin(t);
    const flat = max(0, GROOVE.width - 2 * Math.SQRT1_2 * 2 * GROOVE.round) / pitch, tilt = peak / (om * r); let total = 0;
    for (const [lx, ly, lz, soft, power] of lamps) {
      const x = lx * ct + ly * st - r, y = ly * ct - lx * st, d = Math.hypot(x, y, lz), lr = x / d, lt = y / d, lh = lz / d, E = power / (d * d);
      const ext = (soft / 2 / d) ** 2 + (APERTURE / 2 / dv) ** 2, s2 = s0 * s0 + ext / 4, s = sqrt(s2), st2 = 4 * s0 * s0 + ext, sp2 = 8 * s0 * s0 + ext;
      let hr = lr + vr, ht = lt, hz = lh + vz; const hl = Math.hypot(hr, ht, hz); hr /= hl; ht /= hl; hz /= hl;
      fresnel(hr * vr + hz * vz, n, f); const F = (f[0] + f[1]) / 2, q = -hr / hz, th = ht / hz;
      const inside = min(1, max(0, (Math.PI / 4 - abs(Math.atan(q))) / (2 * s) + .5)), bottom = lh > abs(lr) && vz > abs(vr) ? 1 : 0;
      const kr = inside * F * E / (4 * vz * pitch) * GROOVE.round / (sqrt(TAU) * s), kw = flat / 2 / (Math.SQRT1_2 * vz) * F * E / 4 / (TAU * s2), kc = flat * E / (TAU * sqrt(st2 * sp2));
      const share = r / H;                                           // extra share of rays that meet the wall facing the centre line
      for (let i = 0; i < hiss.v.length; i++) {
        const m = hiss.v[i] * tilt, mx = vertical ? 0 : m, my = vertical ? m : 0; let sum = 0;
        // rounded shoulders and bottom: weak, face every way across the groove
        let e = (th - q * mx + abs(q) * my) * hz; e = e * e / (2 * s2); if (e < 12) sum += kr * exp(-e);
        if (bottom) { e = (th - q * mx + my) * hz; e = e * e / (2 * s2); if (e < 12) sum += kr * exp(-e); }
        for (let w = -1; w < 2; w += 2) {
          const b = w * mx - my, k = 1 / sqrt(2 + b * b);
          // one bounce off a wall, half hidden by the land when the lamp is low
          e = ((hr + w * k) ** 2 + (ht - b * k) ** 2 + (hz - k) ** 2) / (2 * s2);
          if (e < 12) { const a = -w * lr > 0 ? min(1, 2 * lh / (lh - w * lr)) : lh > abs(lr) ? 1 : 0, g = -w * vr > 0 ? min(1, 2 * vz / (vz - w * vr)) : vz > abs(vr) ? 1 : 0; sum += kw * min(a, g) * exp(-e); }
          // two bounces, wall to wall: sends light back the way it came
          const b2 = -w * mx - my, k2 = 1 / sqrt(2 + b2 * b2), c1 = (-w * vr + vz) * k, dr = -2 * c1 * w * k - vr, dt = 2 * c1 * b * k, dz = 2 * c1 * k - vz, c2 = -(dr * w + dt * b2 + dz) * k2;
          if (c2 <= 0) continue;
          const er = lr - dr - 2 * c2 * w * k2, et = lt - dt - 2 * c2 * b2 * k2, ez = lh - dz - 2 * c2 * k2; e = et * et / (2 * st2) + (er * er + ez * ez) / (2 * sp2);
          if (e < 12) { const up = max(0, dz) / max(1e-6, abs(dr)), stay = 1 - min(1, 2 * up / (1 + up)); fresnel(c1, n, f); fresnel(c2, n, f2); sum += kc * min(1, max(0, (1 + w * share) / 2)) * stay * (f[0] * f2[0] + f[1] * f2[1]) / 2 * exp(-e); }
        }
        total += sum * hiss.w[i];
      }
    }
    return total;
  }

  // everything that isn't groove: light on a matt surface, and the lamp mirrored in flat land
  function around(r, t, c) {
    let irr = 0, spec = 0; const dv = Math.hypot(r, c.H), vz = c.H / dv;
    for (const [lx, ly, lz, soft, power] of c.lamps) {
      const x = lx * cos(t) + ly * sin(t) - r, y = ly * cos(t) - lx * sin(t), d = Math.hypot(x, y, lz), E = power / (d * d); irr += E * lz / d;
      const hr = x / d - r / dv, ht = y / d, hz = lz / d + vz, h2 = hr * hr + ht * ht + hz * hz, s2 = GROOVE.land ** 2 + ((soft / 2 / d) ** 2 + (APERTURE / 2 / dv) ** 2) / 4, e = (hr * hr + ht * ht) / h2 / (2 * s2);
      if (e < 12) { fresnel(sqrt(h2) / 2, c.n, f); spec += (f[0] + f[1]) / 2 * E / (4 * vz) * exp(-e) / (TAU * s2); }
    }
    return [irr, spec];
  }

  function context(spec, o) {
    const s = Object.assign({ rOut: 146, rIn: 59.64, rpm: 100 / 3, lpi: 176.5 }, spec), m = MATERIAL[o.material] || MATERIAL.black, c = setup(o);
    return Object.assign(c, { rOut: s.rOut, rIn: s.rIn, pitch: 25.4 / s.lpi, om: s.rpm / 60 * TAU, n: m.n, body: m.body, s0: rad(o.roughDeg || .4), vertical: o.mode === 'vertical', velocity: o.velocity || 10, envelope: o.envelope || 'constant' });
  }

  /* tables, by radius, place round the disc and level. The two halves either side of the lamp mirror each other.
     An offset lamp glints in a strip of even width (Buchmann and Meyer, 1930), so for the desk lamp "place" is the
     sideways distance from the line through lamp and spindle: near side first, then far side, dark beyond the strip. */
  function table(c) {
    const desk = c.light === 'desk', NR = desk ? 6 : c.light === 'torch' ? 9 : 7, NL = desk ? 40 : c.light === 'window' ? 9 : 20, NA = desk ? 128 : c.light === 'torch' ? 25 : 17, half = NA / 2, power = desk ? 1.5 : c.light === 'window' ? 1.2 : 2, T = new Float32Array(NR * NA * NL);
    const strip = min(c.rIn - .5, 1.15 * c.velocity * 10 / c.om + 1200 * c.s0), steps = {}, swing = c.light === 'window' ? .1 : desk || !c.vertical ? .45 : 1;
    for (let i = 0; i < NR; i++) for (let k = 0; k < NL; k++) {
      // steps through the hiss: enough that neighbours tip the groove by less than its own roughness
      const r = c.rIn + (c.rOut - c.rIn) * i / (NR - 1), peak = (k / (NL - 1)) ** power * c.velocity * 10, count = 4 * Math.ceil((c.light === 'window' ? 1 : 2) + swing * .7 * peak / (c.om * r) / c.s0), hiss = steps[count] || (steps[count] = hissSteps(c.envelope, count));
      for (let j = 0; j < NA; j++) {
        let t = j / (NA - 1) * Math.PI; if (desk) { t = Math.asin((j % half) / (half - 1) * strip / r); if (j >= half) t = Math.PI - t; }
        T[(i * NA + j) * NL + k] = groove(r, t, peak, c, hiss);
      }
    }
    const level = new Float32Array(1025); for (let i = 0; i < 1025; i++) level[i] = min(NL - 1.001, (i / 1024) ** (1 / power) * (NL - 1));
    return { T, NR, NA, NL, level, desk, half, strip };
  }

  // radiance of the groove read from the table: r mm, t radians from the lamp, level 0..1
  function read(tab, c, r, t, level) {
    const { T, NR, NA, NL } = tab, x = min(NR - 1.001, max(0, (r - c.rIn) / (c.rOut - c.rIn) * (NR - 1))); let y;
    if (tab.desk) { y = abs(sin(t)) * r / tab.strip * (tab.half - 1); if (y >= tab.half - 1) return 0; if (abs(t) > Math.PI / 2) y += tab.half; } else y = min(NA - 1.001, abs(t) / Math.PI * (NA - 1));
    const b = min(1, max(0, level)) * 1024, b0 = min(1023, b | 0), z = tab.level[b0] + (tab.level[b0 + 1] - tab.level[b0]) * (b - b0), i = x | 0, j = y | 0, k = z | 0, u = x - i, v = y - j, w = z - k, p = (i * NA + j) * NL + k, q = p + NL, P = p + NA * NL, Q = P + NL;
    return (1 - u) * ((1 - v) * (T[p] + (T[p + 1] - T[p]) * w) + v * (T[q] + (T[q + 1] - T[q]) * w)) + u * ((1 - v) * (T[P] + (T[P + 1] - T[P]) * w) + v * (T[Q] + (T[Q + 1] - T[Q]) * w));
  }

  const GAMMA = new Uint8ClampedArray(4097); for (let i = 0; i < 4097; i++) { const a = i / 4096; GAMMA[i] = 255 * (a < .0031308 ? 12.92 * a : 1.055 * a ** (1 / 2.4) - .055) + .5; }
  let lastKey = '', lastTab = null;

  function shade({ N, mmPerPx, spec, levelAt }, options) {
    const o = options || {}, c = context(spec, o), key = JSON.stringify([c, 0]), tab = key === lastKey ? lastTab : table(c); lastKey = key; lastTab = tab;
    const E0 = around(0, 0, c)[0], room = ROOM * E0, veil = .045 * room / Math.PI, landShare = 1 - GROOVE.width / c.pitch, lamp = rad(o.lampAngleDeg || 0), edge = c.rOut + 4, isMap = typeof levelAt !== 'function';
    // light falls off smoothly, so a coarse table does for everything but the grooves; the lamp's own reflection is done per pixel where it can appear
    const AR = 40, AA = 48, irrT = new Float32Array((AR + 2) * (AA + 1)), rMax = N * mmPerPx * .7072; for (let i = 0; i < AR + 2; i++) for (let j = 0; j <= AA; j++) irrT[i * (AA + 1) + j] = around(i / AR * rMax, j / AA * Math.PI, c)[0] + room;
    const [lx, , lz] = c.lamps[0], spot = c.light === 'window' ? -1 : lx * c.H / (c.H + lz), spotR = c.light === 'desk' ? 40 : 15, sx = -sin(lamp) * spot, sy = cos(lamp) * spot;
    const G = new Float32Array(N * N), D = new Float32Array(N * N), kind = new Uint8Array(N * N), sample = [];      // mirrored light, matt light, 1 groove 2 land 3 label 4 table 5 hole
    for (let y = 0, p = 0; y < N; y++) for (let x = 0; x < N; x++, p++) {
      const X = (x + .5 - N / 2) * mmPerPx, Y = (N / 2 - y - .5) * mmPerPx, r = sqrt(X * X + Y * Y), a = Math.atan2(-X, Y); let t = a - lamp; t -= TAU * Math.round(t / TAU);
      const i = r / rMax * AR, i0 = i | 0, j = min(AA - .001, abs(t) / Math.PI * AA), j0 = j | 0, q = i0 * (AA + 1) + j0, u = i - i0, v = j - j0, A = AA + 1;
      D[p] = ((irrT[q] * (1 - v) + irrT[q + 1] * v) * (1 - u) + (irrT[q + A] * (1 - v) + irrT[q + A + 1] * v) * u) / Math.PI;
      const k = kind[p] = r < 3.6 ? 5 : r < 50 ? 3 : r > edge ? 4 : r >= c.rIn && r <= c.rOut ? 1 : 2;
      if (k > 2) continue;
      let g = veil; if (spot >= 0 && (X - sx) ** 2 + (Y - sy) ** 2 < spotR * spotR) g += around(r, t, c)[1] * (k === 1 ? landShare : 1);
      if (k === 1) { g += read(tab, c, r, t, isMap ? levelAt[p] : levelAt(r, a < 0 ? a / TAU + 1 : a / TAU)); if (p % 13 === 0) sample.push(g + max(c.body[0], c.body[1]) * D[p]); }
      G[p] = g;
    }
    // exposure: the brightest hundredth of the grooves is white, but never so long that the label burns out completely
    const s = Float32Array.from(sample).sort(), white = max(s[Math.floor(s.length * .99)] || 0, .8 * E0 / Math.PI / 2.5), gain = 4096 / white, out = new Uint8ClampedArray(4 * N * N);
    const paint = [null, c.body, c.body, [.8, .78, .72], [.10, .085, .07], [.02, .02, .02]]; let seed = 1;
    for (let p = 0, i = 0; p < N * N; p++, i += 4) {
      const m = paint[kind[p]], d = D[p] * gain; seed = (seed * 1664525 + 1013904223) | 0; const g = G[p] * gain, noise = (seed >> 24) * (.12 + .0045 * sqrt(max(0, g + d * m[1])));      // a little camera grain
      out[i] = GAMMA[min(4096, max(0, g + d * m[0] + noise)) | 0]; out[i + 1] = GAMMA[min(4096, max(0, g + d * m[1] + noise)) | 0]; out[i + 2] = GAMMA[min(4096, max(0, g + d * m[2] + noise)) | 0]; out[i + 3] = 255;
    }
    return out;
  }

  /* for the tests: groove radiance / white paper, through the same tables shade() uses. lampTurn: turns anticlockwise from the lamp */
  function probe(spec, o) { const c = context(spec, o), tab = table(c), paper = .8 * around(0, 0, c)[0] / Math.PI; return (r, lampTurn, level) => { let t = lampTurn * TAU; t -= TAU * Math.round(t / TAU); return read(tab, c, r, t, level) / paper; }; }

  return { shade, probe };
});
