#!/usr/bin/env python3
"""Simulated photo of a lathe-cut side under a lamp (geometric optics). SIMULATION ONLY: no disc of ours has been cut.

  python3 scripts/groove/optics.py side.wav photo.jpg --light phone
  python3 scripts/groove/optics.py --cover cover.jpg photo.jpg --light lamp --velocity 10     (no WAV: level map + hiss)
  python3 scripts/groove/optics.py --test            Buchmann-Meyer width, orientation, ray tracer against formulas
  python3 scripts/groove/optics.py --rank            the table of lighting / cutting choices

Method. Every audio sample is one short piece of groove at a known place on the disc with a known tangential
slope m = velocity / groove speed. For each place, light and velocity the mirror condition is solved for the
parts of the groove cross-section, and the result is splatted into the camera image:
  walls      one bounce off a flat wall, tilted T = cot(angle/2) from horizontal; includes shadowing by the land
  corner     two bounces, wall to wall; a 90 degree groove sends light back towards the lamp
  rounding   the curved groove bottom and shoulders: weak, but they face every direction from flat to T
  land       flat mirror between grooves
  body       light scattered inside the material (small for black, large for white stock)
trace() checks these against brute-force rays in the 3D groove, with no use of the formulas.

Coordinates: mm, disc in the z = 0 plane, x right, y up as seen from above, spindle at the origin. The groove runs
anticlockwise from 12 o'clock, rim inwards, as in engine.js. Not modelled: diffraction (rainbow colours), refraction
through clear stock, burrs, warps, cutter ringing, groove depth changes, lens flare."""
import argparse, json, math, sys, time, wave
import numpy as np

TAU = 2 * math.pi
CUT = dict(rpm=100 / 3, lpi=176.5, rOut=146.0, rIn=59.64, rate=44100,
           velocity=10.0,      # cm/s peak groove velocity ...
           ref_db=-6.0,        # ... reached by a sample at this file level (with RIAA: at 1 kHz)
           riaa=False, mode='lateral',      # lateral | vertical | wall (one channel of a stereo cut)
           tip_hz=0.0, tip_um=18.0,         # if tip_hz > 0, level falls towards the centre so this tip can still follow that pitch
           angle=90.0, width=0.065,         # included angle (degrees), groove width at the land (mm)
           bottom=0.004, shoulder=0.004,    # radii of the rounded bottom and shoulders, mm
           rough=0.4, land_rough=0.1)       # rms surface slope, degrees: 0.4 fits the sun streak on the white hard hitter disc, 0.8 a clear Vinyl Draw disc
MATERIAL = dict(black=dict(n=1.5, body=(.012, .012, .013)), red=dict(n=1.55, body=(.22, .012, .03)),
                clear=dict(n=1.585, body=(.02, .02, .02)),       # clear polycarbonate on black card
                white=dict(n=1.55, body=(.75, .77, .8)))
# camera and light: positions in mm; lamp = [(x, y, z, radius)], ring = (radius, width, height)
LIGHT = {
    'lamp': dict(cam=(0, 0, 500), lamp=[(0, 700, 400, 25)]),            # desk lamp, far side, about 30 degrees up
    'lamp-low': dict(cam=(0, 0, 500), lamp=[(0, 700, 120, 25)]),
    'lamp-high': dict(cam=(0, 0, 500), lamp=[(0, 200, 700, 25)]),
    'overhead': dict(cam=(0, 0, 500), lamp=[(0, 60, 500, 25)]),         # small lamp as close as it gets beside the lens
    'area': dict(cam=(0, 0, 500), lamp=[(0, 500, 500, 200)]),           # 40 cm softbox
    'area-near': dict(cam=(0, 0, 500), lamp=[(0, 220, 500, 200)]),      # the same, its edge touching the lens
    'phone': dict(cam=(0, 0, 320), lamp=[(0, 13, 320, 2)]),             # phone flash 13 mm from the lens
    'phone-far': dict(cam=(0, 0, 650), lamp=[(0, 13, 650, 2)]),         # the same with 2x zoom from further up
    'beamsplitter': dict(cam=(0, 0, 500), lamp=[(0, 0, 500, 3)]),       # lamp seen in a glass sheet at 45 degrees
    'ring': dict(cam=(0, 0, 500), ring=(30, 10, 500)),                  # small macro ring light round the lens
    'ring-wide': dict(cam=(0, 0, 500), ring=(120, 20, 500)),
    'swept': dict(cam=(0, 0, 500), ring=(700, 20, 400)),                # long exposure, lamp walked round
}


def lamp_points(light):
    """[(x, y, z, soft radius, share of power)]; every light has total intensity 1."""
    out = []
    if 'ring' in light:
        R, w, h = light['ring']; cx, cy = light.get('centre', (0, 0)); n = int(np.clip(TAU * R / (h * .02), 24, 360)); soft = max(w / 2, TAU * R / n * .5)
        return [(cx + R * math.cos(TAU * i / n), cy + R * math.sin(TAU * i / n), h, soft, 1 / n) for i in range(n)]
    lamps = light['lamp']
    for x, y, z, b in lamps:
        d = math.sqrt(x * x + y * y + z * z)
        if b / d < .06: out.append((x, y, z, b, 1 / len(lamps))); continue
        L = np.array([x, y, z]); a = -L / d; u = np.cross(a, [1, 0, 0] if abs(a[0]) < .9 else [0, 1, 0]); u /= np.linalg.norm(u); w = np.cross(a, u); k = min(7, int(b / d / .05) + 2)
        g = [(i, j) for i in np.linspace(-1, 1, 2 * k + 1) for j in np.linspace(-1, 1, 2 * k + 1) if i * i + j * j <= 1]
        for i, j in g: out.append((*(L + b * (i * u + j * w)), b / k, 1 / len(g) / len(lamps)))
    return out


def fresnel_sp(c, n):
    c = np.clip(np.abs(c), 1e-4, 1); g = np.sqrt(n * n - 1 + c * c)
    return ((c - g) / (c + g)) ** 2, ((n * n * c - g) / (n * n * c + g)) ** 2


def geom(cut):
    psi = math.radians(90 - cut['angle'] / 2)
    return dict(psi=psi, T=math.tan(psi), pitch=25.4 / cut['lpi'], s=math.radians(cut['rough']), sl=math.radians(cut['land_rough']), om=cut['rpm'] / 60 * TAU)


def slopes(v, r, cut):
    """tangential slope of the groove centre line (lateral, vertical); v in mm/s"""
    m = v / (geom(cut)['om'] * r)
    return {'lateral': (m, 0 * m), 'vertical': (0 * m, m), 'wall': (m / 2, m / 2)}[cut['mode']]


def tip_limit(r, cut, hz=None):
    """peak velocity (mm/s) at which the groove bends as tightly as a playback tip: v = (omega r)^2 / (2 pi f R)"""
    return (geom(cut)['om'] * r) ** 2 / (TAU * (hz or cut['tip_hz']) * cut['tip_um'] / 1000)


def taper(r, cut):
    return np.minimum(1, tip_limit(r, cut) / (cut['velocity'] * 10)) if cut['tip_hz'] else np.ones_like(r)


def _dirs(P, Q, er, et):
    d = np.asarray(Q, np.float32) - P; L = np.sqrt((d * d).sum(-1)); d = d / L[..., None]
    return (d * er).sum(-1), (d * et).sum(-1), d[..., 2], L


def response(x, y, v, cam, lamps, cut, n, aperture=2.0, parts=False):
    """Radiance towards the camera of groove at points x, y (N) for velocities v (N,V or V), lamp intensity 1 (per mm2)."""
    g = geom(cut); T, psi, s0 = g['T'], g['psi'], g['s']; F32 = np.float32
    x = np.asarray(x, F32); y = np.asarray(y, F32); r = np.hypot(x, y); z0 = np.zeros_like(x)
    P = np.stack([x, y, z0], -1); er = np.stack([x / r, y / r, z0], -1); et = np.stack([-y / r, x / r, z0], -1)
    v = np.atleast_2d(np.asarray(v, F32)); mx, my = slopes(v, r[:, None], cut); mx = mx.astype(F32); my = my.astype(F32)
    vr, vt, vz, dv = [a[:, None] for a in _dirs(P, cam, er, et)]
    walls = np.zeros(np.broadcast_shapes(mx.shape, vr.shape), F32); corner = walls.copy(); rnd = walls.copy(); dbl = []
    for w in (1, -1):       # double bounce, either wall first; w = +1 is the wall on the outer side
        k = 1 / np.sqrt(1 + T * T + (w * T * mx - my) ** 2); k2 = 1 / np.sqrt(1 + T * T + (-w * T * mx - my) ** 2)
        n1 = (-w * T * k, (w * T * mx - my) * k, k); n2 = (w * T * k2, (-w * T * mx - my) * k2, k2)
        c1 = vr * n1[0] + vt * n1[1] + vz * n1[2]; d1 = [2 * c1 * a - b for a, b in zip(n1, (vr, vt, vz))]
        c2 = -(d1[0] * n2[0] + d1[1] * n2[1] + d1[2] * n2[2]); d2 = [a + 2 * c2 * b for a, b in zip(d1, n2)]
        share = np.clip((1 - w * vr / vz * T) / 2, 0, 1)                      # part of the opening whose rays meet this wall first
        tau = np.maximum(d1[2], 0) / np.maximum(np.abs(d1[0]), 1e-6); gone = np.minimum(1, 2 * tau / (T + tau))      # leaves after one bounce
        s1, p1 = fresnel_sp(c1, n); s2, p2 = fresnel_sp(c2, n); dbl.append((d2, share * (1 - gone) * (c2 > 0) * (d2[2] > 0) * (s1 * s2 + p1 * p2) / 2))
    G = max(0, cut['width'] - 2 * math.sin(psi) * (cut['bottom'] + cut['shoulder'])) / g['pitch']      # flat walls only
    for lx, ly, lz, b, I in lamps:
        lr, lt, lzz, d = [a[:, None] for a in _dirs(P, (lx, ly, lz), er, et)]
        E = I / (d * d); hr, ht, hz = lr + vr, lt + vt, lzz + vz; hl = np.sqrt(hr * hr + ht * ht + hz * hz); hr, ht, hz = hr / hl, ht / hl, hz / hl
        fs, fp = fresnel_sp(hr * vr + ht * vt + hz * vz, n); F = (fs + fp) / 2; ext = (b / 2 / d) ** 2 + (aperture / 2 / dv) ** 2      # angular variance of lamp and lens
        s2 = s0 * s0 + ext / 4; s = np.sqrt(s2); q = -hr / hz; th = ht / hz
        inside = np.clip((psi - np.abs(np.arctan(q))) / (2 * s) + .5, 0, 1); g1 = lambda e: np.exp(-(e * hz) ** 2 / (2 * s2)) / (math.sqrt(TAU) * s)
        up = np.minimum(np.abs(lzz / np.maximum(np.abs(lr), 1e-6)), np.abs(vz / np.maximum(np.abs(vr), 1e-6))) > T
        rnd += inside * F * E / (4 * vz * g['pitch']) * (cut['shoulder'] * g1(th - (q * mx - np.abs(q) / T * my)) + up * cut['bottom'] * g1(th - (q * mx - my)))
        for w in (1, -1):
            k = 1 / np.sqrt(1 + T * T + (w * T * mx - my) ** 2); e2 = (hr + w * T * k) ** 2 + (ht - (w * T * mx - my) * k) ** 2 + (hz - k) ** 2
            def lit(ar, az):
                t = az / np.maximum(np.abs(ar), 1e-6); return np.where(-w * ar > 0, np.minimum(1, 2 * t / (T + t)), t > T)
            walls += G / 2 / (math.cos(psi) * vz) * F * E / 4 * np.minimum(lit(lr, lzz), lit(vr, vz)) * np.exp(-e2 / (2 * s2)) / (TAU * s2)
        st2, sp2 = 4 * s0 * s0 + ext, 8 * s0 * s0 + ext
        for d2, share in dbl:
            dr, dt, dz = lr - d2[0], lt - d2[1], lzz - d2[2]; corner += G * share * E * np.exp(-dt * dt / (2 * st2) - (dr * dr + dz * dz) / (2 * sp2)) / (TAU * np.sqrt(st2 * sp2))
    return (walls, corner, rnd) if parts else walls + corner + rnd


def flat_response(P, cam, lamps, slope, n, aperture=2.0):
    """mirror reflection of flat land per unit area, and irradiance"""
    spec = np.zeros(P.shape[0], np.float32); irr = spec.copy(); ax = np.array([1, 0, 0], np.float32), np.array([0, 1, 0], np.float32); vr, vt, vz, dv = _dirs(P, cam, *ax)
    for lx, ly, lz, b, I in lamps:
        lr, lt, lzz, d = _dirs(P, (lx, ly, lz), *ax); hr, ht, hz = lr + vr, lt + vt, lzz + vz; hl = np.sqrt(hr * hr + ht * ht + hz * hz)
        s2 = slope ** 2 + ((b / 2 / d) ** 2 + (aperture / 2 / dv) ** 2) / 4; fs, fp = fresnel_sp((hr * vr + ht * vt + hz * vz) / hl, n)
        spec += (fs + fp) / 2 * I / (d * d) / (4 * vz) * np.exp(-((hr / hl) ** 2 + (ht / hl) ** 2) / (2 * s2)) / (TAU * s2); irr += I / (d * d) * lzz
    return spec, irr


# ---------- the signal ----------
def riaa_gain(f):
    H = lambda f: np.abs((1 + 1j * TAU * f * 3180e-6) * (1 + 1j * TAU * f * 75e-6) / (1 + 1j * TAU * f * 318e-6)); return H(np.asarray(f, float)) / H(1000.)


def riaa_fir(rate, taps=511):
    from scipy.signal import firwin2
    f = np.linspace(0, rate / 2, 2049); return firwin2(taps, f, riaa_gain(f), fs=rate)


def hiss(kind='gauss', lo=3000, hi=8000, rate=44100, n=1 << 20, seed=1):
    """unit-peak hiss. gauss: as engine.js; clipped: hard-limited and band-passed 8 times; fm: constant envelope, wandering pitch; tone: steady sine at lo"""
    rng = np.random.default_rng(seed); f = np.fft.rfftfreq(n, 1 / rate); band = lambda x: np.fft.irfft(np.fft.rfft(x) * ((f > lo) & (f < hi)), n)
    if kind == 'tone': return np.sin(TAU * round(lo * n / rate) / n * np.arange(n)).astype(np.float32)
    if kind == 'fm':
        w = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * (f < (hi - lo) / 6), n); w /= w.std()
        return np.sin(TAU * np.cumsum((lo + hi) / 2 + (hi - lo) / 2 * np.tanh(w)) / rate).astype(np.float32)
    x = band(rng.standard_normal(n)); x /= x.std()
    if kind == 'clipped':
        for _ in range(8): x = band(np.clip(x, -.7, .7))
        return np.clip(x / np.percentile(np.abs(x), 99.5), -1, 1).astype(np.float32)
    x = np.tanh(x / 2.5 * 1.2); return (x / np.abs(x).max()).astype(np.float32)


def tone(path, size=512):
    """plain port of engine.js tone(), style 'fine'"""
    from PIL import Image
    from scipy.ndimage import gaussian_filter
    im = Image.open(path).convert('RGB'); k = min(im.size); a, b = (im.width - k) // 2, (im.height - k) // 2
    g = np.asarray(im.crop((a, b, a + k, b + k)).resize((size, size), Image.BOX), float) / 255 @ [.2126, .7152, .0722]
    g = gaussian_filter(g, .6); yy, xx = np.mgrid[:size, :size]; srt = np.sort(g[np.hypot(xx - size / 2 + .5, yy - size / 2 + .5) < size / 2]); lo, hi = np.percentile(srt, [2, 98])
    return (.5 * np.clip((g - lo) / max(hi - lo, 1e-3), 0, 1) + .5 * np.searchsorted(srt, g.ravel()).reshape(g.shape) / len(srt)).astype(np.float32)


class Side:
    """groove velocity (mm/s) sample by sample, from a WAV, or from a level map (0..1, 1 = loudest) and a hiss loop"""
    def __init__(self, cut, wav=None, tone_map=None, noise=None, floor_db=-30, invert=False):
        self.cut = cut; self.w = None
        if wav:
            w = wave.open(wav, 'rb'); assert w.getsampwidth() == 2, '16-bit WAV please'
            cut['rate'] = w.getframerate(); ch = w.getnchannels(); a = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, ch)
            if ch == 2: cut['mode'] = 'vertical' if np.corrcoef(a[::97, 0], a[::97, 1])[0, 1] < 0 else 'lateral'
            self.w = a[:, 0]
        self.per = 60 / cut['rpm'] * cut['rate']; self.pitch = 25.4 / cut['lpi']; self.k = cut['velocity'] * 10 / 10 ** (cut['ref_db'] / 20); self.fir = riaa_fir(cut['rate']) if cut['riaa'] else None
        if wav: self.n = len(self.w)
        else:
            self.map = 1 - tone_map if invert else tone_map; self.noise = hiss(rate=cut['rate']) if noise is None else noise
            self.n = int(math.floor((cut['rOut'] - cut['rIn']) / self.pitch + 1e-9) * self.per); self.floor = 10 ** (floor_db / 20)

    def place(self, i):
        t = i / self.per; r = self.cut['rOut'] - t * self.pitch; a = (t % 1) * TAU
        return -np.sin(a) * r, np.cos(a) * r, r, a

    def velocity(self, i0, i1, x, y):
        f = self.fir; pad = len(f) // 2 if f is not None else 0
        if self.w is not None: a = np.pad(self.w[max(0, i0 - pad):i1 + pad].astype(np.float32) / 32768, (max(0, pad - i0), max(0, i1 + pad - self.n)))
        else: a = np.take(self.noise, np.arange(i0 - pad, i1 + pad), mode='wrap') * 10 ** (self.cut['ref_db'] / 20)
        if f is not None:
            from scipy.signal import fftconvolve
            a = fftconvolve(a, f, 'valid')
        if self.w is None:
            m = self.map; n = m.shape[0]; u = np.clip((.5 + x / (2 * self.cut['rOut'])) * n, 0, n - 1).astype(np.int32); q = np.clip((.5 - y / (2 * self.cut['rOut'])) * n, 0, n - 1).astype(np.int32)
            a = a * (self.floor + (1 - self.floor) * m[q, u])
        return (a * self.k * taper(np.hypot(x, y), self.cut)).astype(np.float32)


# ---------- camera ----------
class Camera:
    """pinhole at cam looking at the spindle; roll (degrees) turns the photo"""
    def __init__(self, cam, size, roll=0, fill=.92, edge=150):
        C = np.array(cam, float); f = -C / np.linalg.norm(C); rt = np.cross(f, [0, 1, 0.]); rt /= np.linalg.norm(rt); up = np.cross(rt, f)
        c, s = math.cos(math.radians(roll)), math.sin(math.radians(roll)); self.C, self.f, self.r, self.u, self.size = C, f, c * rt + s * up, c * up - s * rt, size
        self.k = 1; t = np.linspace(0, TAU, 200); X, Y = self.project(edge * np.cos(t), edge * np.sin(t)); self.k = fill * size / 2 / max(np.abs(X - size / 2).max(), np.abs(Y - size / 2).max())

    def project(self, x, y):
        f, r, u, C = self.f, self.r, self.u, self.C; a = -(C @ f) + x * f[0] + y * f[1]
        return self.size / 2 + self.k * (x * r[0] + y * r[1] - C @ r) / a, self.size / 2 - self.k * (x * u[0] + y * u[1] - C @ u) / a

    def ground(self):
        i = np.arange(self.size) + .5 - self.size / 2; X, Y = np.meshgrid(i, -i); d = self.f + (X[..., None] * self.r + Y[..., None] * self.u) / self.k
        t = -self.C[2] / np.minimum(d[..., 2], -1e-6); return self.C[0] + t * d[..., 0], self.C[1] + t * d[..., 1]


def groove_image(side, cam, light, mat, stride=1, spin=0, log=None):
    """mean radiance of the groove in each camera pixel (nan where there is no groove)"""
    from scipy.ndimage import gaussian_filter
    size = cam.size; cut, lamps = side.cut, lamp_points(light); n = MATERIAL[mat]['n']; probe = []
    for j in np.linspace(0, max(1, side.n - 40000), 24).astype(int):
        i = np.arange(j, min(side.n, j + 40000)); probe.append(side.velocity(j, i[-1] + 1, *side.place(i)[:2]))
    vmax = max(1e-3, 1.2 * max(np.abs(p).max() for p in probe)); centred = math.hypot(*cam.C[:2]) < 1e-6 and 'ring' in light and light.get('centre', (0, 0)) == (0, 0)
    if log is not None: log.update(vmax=vmax / 1.2, vrms=float(np.sqrt(np.mean(np.concatenate(probe) ** 2))))
    nR = 40; nA = 8 if centred else 1080 if len(lamps) < 40 else 180; nV = 193 if len(lamps) < 40 else 129; sp = math.radians(spin)
    R = np.linspace(cut['rIn'] - .5, cut['rOut'] + .5, nR); A = np.arange(nA + 1) * TAU / nA; V = np.linspace(-vmax, vmax, nV)
    lut = np.concatenate([response(-np.sin(A + sp) * r, np.cos(A + sp) * r, V, cam.C, lamps, cut, n).ravel() for r in R]).astype(np.float32)
    tot = np.zeros(size * size); cnt = np.zeros(size * size); step = 1 << 20; rng = np.random.default_rng(3)
    for i0 in range(0, side.n, step):
        i = np.arange(i0, min(side.n, i0 + step), dtype=np.float64); x, y, r, a = side.place(i); v = side.velocity(i0, i0 + len(i), x, y)
        if stride > 1: o = i0 // step % stride; x, y, r, a, v = [q[o::stride] for q in (x, y, r, a, v)]
        if spin: x, y = x * math.cos(sp) - y * math.sin(sp), x * math.sin(sp) + y * math.cos(sp)
        ri = np.clip((r - R[0]) / (R[1] - R[0]) + rng.random(len(r)), 0, nR - 1).astype(np.int64)      # dithered in radius
        af = a * nA / TAU; ai = np.minimum(af.astype(np.int64), nA - 1); af = (af - ai).astype(np.float32)
        vf = np.clip((v + vmax) / (2 * vmax) * (nV - 1), 0, nV - 1.001); vi = vf.astype(np.int64); vf = (vf - vi).astype(np.float32); b = (ri * (nA + 1) + ai) * nV + vi
        e = (lut[b] * (1 - vf) + lut[b + 1] * vf) * (1 - af) + (lut[b + nV] * (1 - vf) + lut[b + nV + 1] * vf) * af
        X, Y = cam.project(x, y); k = np.clip(Y, 0, size - 1).astype(np.int64) * size + np.clip(X, 0, size - 1).astype(np.int64)
        tot += np.bincount(k, e, size * size); cnt += np.bincount(k, minlength=size * size)
    tot, cnt = tot.reshape(size, size), cnt.reshape(size, size); return np.where(cnt > 0, gaussian_filter(tot, .5) / np.maximum(gaussian_filter(cnt, .5), 1e-9), np.nan)


def scene(side, light='lamp', material='black', size=1200, ambient=.03, roll=0, spin=0, stride=1, log=None, edge=150., label=50.):
    """linear radiance image, RGB, and the camera. ambient = room light as a share of the lamp's light at the spindle"""
    light = LIGHT[light] if isinstance(light, str) else light; cut = side.cut; mat = MATERIAL[material]; cam = Camera(light['cam'], size, roll, edge=edge); lamps = lamp_points(light)
    g = groove_image(side, cam, light, material, stride, spin, log); x, y = cam.ground(); r = np.hypot(x, y); P = np.stack([x, y, 0 * x], -1).reshape(-1, 3).astype(np.float32)
    spec, irr = [a.reshape(size, size) for a in flat_response(P, cam.C, lamps, geom(cut)['sl'], mat['n'])]
    amb = ambient * float(flat_response(np.zeros((1, 3), np.float32), cam.C, lamps, .01, 1.5)[1][0]); G = cut['width'] / geom(cut)['pitch']; lit = (irr + amb)[..., None] / math.pi
    veil = .045 * amb / math.pi * (1 + .5 * np.sin(x / 90 + 1) * np.cos(y / 70)); gm = np.isfinite(g); land = np.where(gm, 1 - G, 1.)          # veil: the room, mirrored in the disc
    disc = np.array(mat['body']) * lit + (veil + land * spec + np.nan_to_num(g))[..., None]
    img = np.where((r < edge)[..., None], disc, np.array([.10, .085, .07]) * lit * (1 + .12 * np.sin(y / 3 + 3 * np.sin(x / 80)))[..., None])
    img = np.where((r < label)[..., None], np.array([.80, .78, .72]) * lit, img); return np.where((r < 3.6)[..., None], .02 * lit, img), cam


def photograph(img, exposure=1., grain=.006, seed=5, bloom=.02):
    """linear radiance -> 8-bit photo. Exposure 1 puts the 99th percentile of the grooves at white, as a photographer would"""
    from scipy.ndimage import gaussian_filter
    n = img.shape[0]; yy, xx = np.mgrid[:n, :n]; rr = np.hypot(xx - n / 2, yy - n / 2) / n; a = np.minimum(img * exposure / np.percentile(img[(rr > .19) & (rr < .45)].max(-1), 99), 40)
    a = a * (1 - bloom) + bloom * np.stack([gaussian_filter(a[..., c], n / 90) for c in range(3)], -1); a = np.stack([gaussian_filter(a[..., c], .6) for c in range(3)], -1)
    a = a * (1 - .5 * rr[..., None] ** 2); a = a + np.random.default_rng(seed).standard_normal(a.shape) * np.sqrt(grain ** 2 * np.clip(a, 0, 1) + (grain / 2) ** 2)
    a = np.clip(a, 0, 1); return (np.where(a < .0031308, 12.92 * a, 1.055 * a ** (1 / 2.4) - .055) * 255 + .5).astype(np.uint8)


# ---------- how visible is it ----------
def visibility(light='lamp', material='black', noise=None, ambient=.03, floor_db=-30, cut=None, nr=20, na=240, cell=2.0):
    """Lay loudest hiss and quietest hiss side by side at every place: which is brighter, and can one photo tell?
    seen = Michelson contrast over 0.2 AND difference over 2% of the photo's white AND over twice the glitter noise of a 2 mm patch.
    Exact velocity statistics, no random picture. 'corr' is how well one photo follows the picture if grey levels are read off directly (sign included)."""
    cut = dict(CUT, **(cut or {})); li = LIGHT[light] if isinstance(light, str) else light; lamps = lamp_points(li); mat = MATERIAL[material]; h = hiss('fm', 1000, 3000) if noise is None else noise
    if cut['riaa']:
        from scipy.signal import fftconvolve
        h = fftconvolve(h, riaa_fir(cut['rate']), 'same')
    pk = float(np.abs(h).max()); u = np.linspace(-pk, pk, 241); w = np.histogram(h[::7], np.append(u, 2 * u[-1] - u[-2]) - (u[1] - u[0]) / 2)[0]; w = w / w.sum(); om = geom(cut)['om']
    R = np.linspace(cut['rIn'], cut['rOut'], nr); A = (np.arange(na) + .5) * TAU / na; rr, aa = np.meshgrid(R, A, indexing='ij'); rr, aa = rr.ravel(), aa.ravel(); x, y = -np.sin(aa) * rr, np.cos(aa) * rr
    top = (cut['velocity'] * 10 * taper(rr, cut))[:, None]; res = lambda g: response(x, y, u * top * g, li['cam'], lamps, cut, mat['n']); lv = res(1); loud = lv @ w; var = np.maximum((lv ** 2) @ w - loud ** 2, 0); quiet = res(10 ** (floor_db / 20)) @ w
    spec, irr = flat_response(np.stack([x, y, 0 * x], -1).astype(np.float32), li['cam'], lamps, geom(cut)['sl'], mat['n']); E0 = float(flat_response(np.zeros((1, 3), np.float32), li['cam'], lamps, .01, 1.5)[1][0])
    base = np.mean(mat['body']) * (irr + ambient * E0) / math.pi + .045 * ambient * E0 / math.pi + (1 - cut['width'] / geom(cut)['pitch']) * spec
    L, Q = loud + base, quiet + base; area = rr / rr.sum(); white = np.sort(np.concatenate([L, Q]))[int(.99 * 2 * len(L))]
    f = np.abs(np.fft.rfft(h[:1 << 18])) ** 2; bw = max(50., f.sum() ** 2 / (f ** 2).sum() * cut['rate'] / (1 << 18))      # effective bandwidth, Hz
    looks = np.maximum(1, 2 * bw * cell / (om * rr)) * cell / geom(cut)['pitch']; c = np.abs(L - Q) / (L + Q); seen = (c > .2) & (np.abs(L - Q) > .02 * white) & (np.abs(L - Q) > 2 * np.sqrt(var / looks)); up = L > Q
    paper = .8 * E0 / math.pi; return dict(seen=float(area[seen].sum()), hiss_bright=float(area[seen & up].sum()), smooth_bright=float(area[seen & ~up].sum()), contrast=float((c * area)[seen].sum() / max(1e-9, area[seen].sum())),
        ratio=float(np.median(np.maximum(L, Q) / np.minimum(L, Q))), mean_contrast=float((c * area).sum()), quiet_vs_paper=float(np.median(Q) / paper), loud_vs_paper=float(np.median(L) / paper), corr=float(((L - Q) * area).sum() / (np.abs(L - Q) * area).sum()))


def heat(h, cut, rate=44100):
    """mean square drive current of an accelerating (mass-limited) head, relative: velocity squared times frequency squared"""
    f = np.fft.rfftfreq(len(h), 1 / rate); H = np.fft.rfft(h) * (riaa_gain(f) if cut.get('riaa') else 1) * f; return float((np.abs(H) ** 2).sum() / len(h) ** 2 * cut.get('velocity', 10) ** 2)


# ---------- brute-force ray tracer ----------
def trace(cut, n, cam, P, v_of_s, rays=300000, seed=0, length=20., bounces=5):
    """Shoot rays from the camera at groove near point P (x, y). Returns exit directions (radial, tangential, up), Fresnel weights, bounces.
    Surface: z = shoulder(bottom(rho - x(s)) + y(s) - depth), x' and y' from the velocity waveform v_of_s(s mm) -> mm/s."""
    g = geom(cut); T, psi, pitch = g['T'], g['psi'], g['pitch']; rng = np.random.default_rng(seed); r = math.hypot(*P); er = np.array([P[0] / r, P[1] / r, 0]); et = np.array([-er[1], er[0], 0]); L = length
    s = np.linspace(0, L, int(L / .0004)); m = v_of_s(s) / (g['om'] * r); disp = np.cumsum(m) * (s[1] - s[0]); disp -= disp.mean()
    kx, ky = {'lateral': (1, 0), 'vertical': (0, 1), 'wall': (.5, .5)}[cut['mode']]; W = cut['width'] / 2; Rb, Rs = cut['bottom'], cut['shoulder']; pt = np.linspace(0, psi, 600); ub = Rb * math.sin(psi); off = Rb * (1 - math.cos(psi)) - T * ub
    B = lambda u: np.where(np.abs(u) < ub, Rb - np.sqrt(np.maximum(Rb * Rb - u * u, 0)), T * np.abs(u) + off); dB = lambda u: np.where(np.abs(u) < ub, u / np.sqrt(np.maximum(Rb * Rb - u * u, 1e-12)), T * np.sign(u))
    q = pt[::-1]; ss = -T * Rs * np.sin(q); zs = -Rs * (1 - np.cos(q)); join = zs[0] - ss[0]; depth = T * W + off      # shoulder arc against the unrounded wall height w
    S = lambda w: np.where(w < ss[0], w + join, np.interp(w, ss, zs)); dS = lambda w: np.where(w < ss[0], 1., np.where(w > 0, 0, np.interp(w, ss, np.tan(q) / T)))
    def surf(rho, sq):
        i = np.clip(sq / L * (len(s) - 1), 0, len(s) - 1).astype(np.int64); u = (rho - kx * disp[i] + pitch / 2) % pitch - pitch / 2; w = B(u) + ky * disp[i] - depth; return S(w), u, w, m[i]
    C = np.array(cam, float) - [P[0], P[1], 0]; vv = C / np.linalg.norm(C); v = np.array([vv @ er, vv @ et, vv[2]]); o = np.stack([rng.uniform(-pitch / 2, pitch / 2, rays), rng.uniform(1, L - 1, rays), np.zeros(rays)], 1) + v * (.005 / v[2])
    d = np.tile(-v, (rays, 1)); ws = np.ones(rays); wp = np.ones(rays); alive = np.arange(rays); out = np.zeros(rays, bool); nb = np.zeros(rays, int)
    for b in range(bounces):
        p, e = o[alive], d[alive]; act = np.arange(len(alive)); hit = np.zeros(len(alive), bool)
        for _ in range(400):
            gap = p[act, 2] - surf(p[act, 0], p[act, 1])[0]; h = gap < 2e-6; hit[act[h]] = True; k = ~h & ~((p[act, 2] > .02) & (e[act, 2] > 0)); act, gap = act[k], gap[k]
            if not len(act): break
            p[act] += e[act] * (np.maximum(gap, 1e-6) / (np.abs(e[act, 2]) + T * np.abs(e[act, 0]) + .3 * np.abs(e[act, 1])))[:, None]
        o[alive], d[alive] = p, e; out[alive[~hit]] = True; alive = alive[hit]
        if not len(alive): break
        p, e = o[alive], d[alive]; _, u, w, mm = surf(p[:, 0], p[:, 1]); a = dS(w); zr = a * dB(u); zt = a * (-dB(u) * kx * mm + ky * mm)
        N = np.stack([-zr, -zt, np.ones(len(zr))], 1); N /= np.linalg.norm(N, axis=1)[:, None]; k = rng.standard_normal(N.shape) * g['s']; k -= (k * N).sum(1)[:, None] * N; N += k; N /= np.linalg.norm(N, axis=1)[:, None]
        c = -(e * N).sum(1); fs, fp = fresnel_sp(c, n); ws[alive] *= fs; wp[alive] *= fp; d[alive] = e + 2 * c[:, None] * N; o[alive] = p + N * 4e-6; nb[alive] += 1
    return d, (ws + wp) / 2 * out, nb


# ---------- tests ----------
def test():
    ok = True; n = 1.5
    def say(name, good, text): nonlocal ok; ok &= bool(good); print(('ok   ' if good else 'FAIL ') + name + ': ' + text, flush=True)
    # 1 Buchmann-Meyer: far lamp and camera, a tone of peak velocity V. Full width should be 2V/omega at any radius
    V = 80.; om = geom(CUT)['om']; cut = dict(CUT, rough=.03); far = 1e5; lamp = [(0, far * math.cos(.6), far * math.sin(.6), 1, 1)]; cam = (0, 0, far); v = V * np.sin(np.linspace(0, TAU, 2001))
    for r in (70, 100, 140):
        x = np.linspace(-45, 45, 1801); I = response(x, np.sqrt(r * r - x * x), v, cam, lamp, cut, n).mean(1); w = np.ptp(x[I > .25 * I.max()]); say(f'Buchmann-Meyer, formulas, r={r}', abs(w * om / 2 / V - 1) < .05, f'{w:.1f} mm wide, 2v/omega = {2 * V / om:.1f}')
    c2 = dict(CUT, rough=.05, bottom=.02, shoulder=.02, width=.08); L = np.array([0, math.cos(.6), math.sin(.6)])      # rays in the 3D groove; big rounding only to collect enough light
    for r in (70, 140):
        X = np.arange(-30, 30.1, 1.); wid = []
        for x in X:
            y = math.sqrt(r * r - x * x); d, f, _ = trace(c2, n, cam, (x, y), lambda s: V * np.sin(TAU * s / .1), 60000, length=4.); wid.append(f[d @ np.array([L[1] * y / r, L[1] * x / r, L[2]]) > math.cos(.008)].sum())
        wid = np.array(wid); w = np.ptp(X[wid > .15 * wid.max()]) + 1; say(f'Buchmann-Meyer, traced rays, r={r}', abs(w * om / 2 / V - 1) < .08, f'{w:.0f} mm wide, 2v/omega = {2 * V / om:.1f}')
    # 2 ray tracer against formulas: brightness of groove lit by a lamp of 1 degree radius
    for name, mode, V, lp, ang, az in [('corner, smooth, coaxial lamp', 'lateral', 0, (0, 0, 500), 90, 90), ('corner, lateral 5 cm/s', 'lateral', 50, (0, 0, 500), 90, 90), ('corner, vertical 5 cm/s', 'vertical', 50, (0, 0, 500), 90, 90), ('88 degree groove, coaxial', 'lateral', 0, (0, 0, 500), 88, 90),
             ('87 degrees, lamp 53 mm off', 'lateral', 0, (0, 53, 500), 87, 0), ('wall, low lamp', 'lateral', 20, (0, -700, 180), 90, 0), ('rounding, 30 degree lamp', 'lateral', 20, (0, 700, 400), 90, 0), ('rounding, vertical', 'vertical', 20, (0, 700, 400), 90, 0)]:
        cut = dict(CUT, mode=mode, angle=ang); a = math.radians(az); P = (-math.sin(a) * 100, math.cos(a) * 100); cam = (0, 0, 500); d, f, nb = trace(cut, n, cam, P, lambda s: V * np.sin(TAU * s / .1), 1500000 if 'round' in name else 400000, length=8.)
        l = np.array(lp, float) - [P[0], P[1], 0]; D = np.linalg.norm(l); l /= D; l = np.array([(l[0] * P[0] + l[1] * P[1]) / 100, (-l[0] * P[1] + l[1] * P[0]) / 100, l[2]]); rad = math.radians(1.); got = f[(d @ l) > math.cos(rad)]; mc = got.sum() / len(f) / (TAU * (1 - math.cos(rad)))
        val = float(response([P[0]], [P[1]], V * np.sin(np.linspace(0, TAU, 721)[:-1]), cam, [(*lp, D * math.tan(rad), D * D)], cut, n, aperture=0).mean()); say(name, abs(mc / val - 1) < .25, f'rays {mc:.4f} ({(got > 0).sum()} hits), formula {val:.4f}')
    # 3 orientation: a loud patch right of centre and above it must land right and up in the photo
    m = np.zeros((512, 512), np.float32); m[120:180, 330:390] = 1; side = Side(dict(CUT, mode='vertical'), tone_map=m); img = groove_image(side, Camera((0, 0, 500), 300), LIGHT['beamsplitter'], 'black', stride=8); yy, xx = np.where(img < np.nanmedian(img) * .4); want = [.5 + (q / 512 - .5) * .92 * 146 / 150 for q in (360, 150)]
    say('orientation', len(xx) and abs(xx.mean() / 300 - want[0]) < .02 and abs(yy.mean() / 300 - want[1]) < .02, f'patch belongs at {want[0]:.2f} across, {want[1]:.2f} down; seen at {xx.mean() / 300:.2f}, {yy.mean() / 300:.2f} (not mirrored)')
    # an out-of-phase stereo WAV is a vertical cut, an in-phase one is lateral
    import os, tempfile
    for sign, want in ((-1, 'vertical'), (1, 'lateral')):
        t = np.round(8000 * np.sin(np.arange(44100) * .2)).astype('<i2'); fd, p = tempfile.mkstemp('.wav'); os.close(fd)
        with wave.open(p, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(44100); w.writeframes(np.stack([t, sign * t], 1).tobytes())
        c = dict(CUT); Side(c, wav=p); os.unlink(p); say('stereo WAV', c['mode'] == want, f'right = {sign:+d} x left is read as {c["mode"]}')
    # 4 a lamp walked all the way round averages the picture away
    r = visibility('swept'); say('swept lamp', r['mean_contrast'] < .1, f"mean contrast {r['mean_contrast']:.3f}, picture seen on {100 * r['seen']:.0f}% of the disc"); return ok


def rank():
    def row(name, light, mat='black', noise=None, **cut):
        r = visibility(light, mat, noise, cut=cut); print(f"{name:52s} seen {100 * r['seen']:5.1f}% (hiss bright {100 * r['hiss_bright']:5.1f}, smooth bright {100 * r['smooth_bright']:5.1f}) ratio {r['ratio']:6.2f} quiet/paper {r['quiet_vs_paper']:.3f}", flush=True)
    print('SIMULATED. Engine defaults (10 cm/s peak, constant-envelope 1-3 kHz, 176.5 lpi), black, 90 degree groove, roughness 0.4 unless stated. seen = share of the grooved area')
    for mode in ('lateral', 'vertical'):
        for li in LIGHT: row(f'{mode}, {li}', li, mode=mode)
    for what, vals in (('velocity', (2, 3, 5, 10)), ('angle', (86, 88, 92)), ('rough', (.2, .8, 1.5))):
        print()
        for v in vals:
            for mode in ('lateral', 'vertical'):
                for li in ('phone-far', 'beamsplitter'): row(f'{what} {v}, {mode}, {li}', li, mode=mode, **{what: v})
    print()
    for mat in MATERIAL: row(f'{mat}, lateral, phone-far', 'phone-far', mat)
    print('\nsignals, lateral; heat relative to the first row, before any taper'); h0 = heat(hiss('fm', 1000, 3000), {})
    for kind, lo, hi in (('fm', 1000, 3000), ('gauss', 1000, 3000), ('tone', 1500, 1500), ('fm', 3000, 8000), ('gauss', 3000, 8000)):
        h = hiss(kind, lo, hi)
        for li in ('phone-far', 'phone', 'lamp'): row(f'{kind} {lo}-{hi} Hz, heat {heat(h, {}) / h0:.2f}, {li}', li, noise=h, tip_hz=hi)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument('files', nargs='*', help='side.wav photo.jpg, or photo.jpg with --cover')
    p.add_argument('--cover'); p.add_argument('--light', default='lamp', choices=LIGHT); p.add_argument('--lamp', type=float, nargs=4, metavar=('X', 'Y', 'Z', 'RADIUS')); p.add_argument('--cam', type=float, nargs=3, metavar=('X', 'Y', 'Z')); p.add_argument('--material', default='black', choices=MATERIAL)
    for k in ('velocity', 'ref_db', 'lpi', 'rpm', 'angle', 'width', 'rough', 'bottom', 'shoulder', 'rOut', 'rIn', 'tip_hz'): p.add_argument('--' + k.replace('_', '-'), dest=k, type=float, default=CUT[k])
    p.add_argument('--riaa', action=argparse.BooleanOptionalAction, help='the cutting chain adds RIAA. Default: yes for a WAV (engine.js takes it out of the file), no for --cover'); p.add_argument('--mode', default='lateral', choices=('lateral', 'vertical', 'wall')); p.add_argument('--hiss', default='fm', choices=('gauss', 'clipped', 'fm', 'tone')); p.add_argument('--band', type=float, nargs=2, default=(1000, 3000)); p.add_argument('--floor-db', type=float, default=-30); p.add_argument('--invert', action=argparse.BooleanOptionalAction, default=True, help='with --cover: loud where the cover is dark (default)')
    p.add_argument('--size', type=int, default=1200); p.add_argument('--stride', type=int, default=1, help='use every Nth sample (faster, grainier)'); p.add_argument('--roll', type=float, default=0); p.add_argument('--spin', type=float, default=0); p.add_argument('--ambient', type=float, default=.03); p.add_argument('--exposure', type=float, default=1, help='multiplies the automatic exposure'); p.add_argument('--grain', type=float, default=.006)
    p.add_argument('--test', action='store_true'); p.add_argument('--rank', action='store_true'); a = p.parse_args()
    if a.test: sys.exit(0 if test() else 1)
    if a.rank: return rank()
    from PIL import Image
    t = time.time(); cut = dict(CUT, **{k: getattr(a, k) for k in CUT if hasattr(a, k)}); light = dict(LIGHT[a.light]); cut['riaa'] = not a.cover if a.riaa is None else a.riaa
    if a.lamp: light = dict(cam=light['cam'], lamp=[tuple(a.lamp)])
    if a.cam: light['cam'] = tuple(a.cam)
    if a.cover and len(a.files) == 1: side = Side(cut, tone_map=tone(a.cover), noise=hiss(a.hiss, *a.band), floor_db=a.floor_db, invert=a.invert)
    elif len(a.files) == 2: side = Side(cut, wav=a.files[0])
    else: p.error('give side.wav photo.jpg, or --cover cover.jpg photo.jpg')
    log = {}; img, _ = scene(side, light, a.material, a.size, a.ambient, a.roll, a.spin, a.stride, log); Image.fromarray(photograph(img, a.exposure, a.grain)).save(a.files[-1], quality=92)
    print(json.dumps(dict(simulated=True, out=a.files[-1], mode=cut['mode'], peak_cm_s=round(float(log['vmax']) / 10, 2), rms_cm_s=round(log['vrms'] / 10, 2), seconds=round(time.time() - t, 1))))


if __name__ == '__main__': main()
