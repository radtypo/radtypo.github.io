"""Simulated phone photos of the test disc (make_test.js), quickly: brightness from optics.py's formulas, the picture
from the disc's own layout. SIMULATION ONLY. exact() goes the long way, sample by sample from the WAV."""
import math, os, sys
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
import cv2, numpy as np
from scipy import ndimage, stats
import optics as O, read_test as R

LEV = np.array([0, .3, .7, 1, 1.5, 2, 3, 4, 5, 6.5, 8, 10, 13, 16.])
PH = np.sin(2 * np.pi * (np.arange(720) + .5) / 720); GS = np.tanh(stats.norm.ppf((np.arange(501) + .5) / 501) / 2.5 * 1.2) / .97


def light(height=650, off=13, direction=90, cam=(0, 0), lamp_extra=(0, 0), radius=2):
    d = math.radians(direction); x, y = cam
    return dict(cam=(x, y, height), lamp=[(x + off * math.cos(d) + lamp_extra[0], y + off * math.sin(d) + lamp_extra[1], height, radius)])


def table(cut, li, wave, mode, level):
    """mean and mean square brightness on a grid of radius, angle, level"""
    r = np.linspace(58, 147, 9); a = np.arange(48) * O.TAU / 48; rr, aa = [q.ravel() for q in np.meshgrid(r, a, indexing='ij')]
    c = dict(cut, mode=mode); m = np.zeros((9, 48, len(LEV))); s = m.copy(); lamps = O.lamp_points(li)
    for k, v in enumerate(LEV):
        q = O.response(-np.sin(aa) * rr, np.cos(aa) * rr, wave * v * 10 * level, li['cam'], lamps, c, 1.5); m[..., k] = q.mean(1).reshape(9, 48); s[..., k] = q.var(1).reshape(9, 48)
    return m, s


def photo(plan, stereo=False, head='stereo', li=None, rough=.4, angle=90., level=1., high=1., ppm=0., bend=0., spin=0., size=2000, blur=.8, tilt=(0, 0), ambient=.03,
          exposure=.95, grain=.008, curve=1., quality=90, mirror=False, seed=1, hiss=True):
    """-> uint8 BGR photo. bend: degrees of extra wander. level: how far off the cutter's level is. high: how well 3-8 kHz is cut.
    curve: the phone's own contrast (1 = plain sRGB)."""
    li = li or light(); cut = dict(O.CUT, lpi=plan['lpi'], rough=rough, angle=angle, rOut=plan['rOut'], rIn=plan['rIn']); D = R.design(plan, stereo, .1, 3600); rng = np.random.default_rng(seed)
    v, code = D['v'].copy(), D['code'].copy(); vert = code >= 4; sig = code % 4
    if head == 'mono': v[vert] = 0
    v[sig == 2] *= high
    if not hiss: v[:] = 0
    v *= plan['top'] / 10
    tabs = {(w, m): table(cut, li, GS if w else PH, m, level) for w in (0, 1) for m in (('lateral', 'vertical') if stereo and head == 'stereo' else ('lateral',))}
    def fast(side, cam, *_, **__):
        ss = 2 if size < 2600 else 1; n = cam.size * ss; i = (np.arange(n) + .5) / ss - cam.size / 2; X, Y = np.meshgrid(i, -i)
        d = cam.f + (X[..., None] * cam.r + Y[..., None] * cam.u) / cam.k; t = -cam.C[2] / np.minimum(d[..., 2], -1e-6); x, y = cam.C[0] + t * d[..., 0], cam.C[1] + t * d[..., 1]
        r = np.hypot(x, y); a = np.degrees(np.arctan2(-x, y)) % 360; ok = (r < cut['rOut']) & (r > cut['rIn']); r, a = r[ok], a[ok]
        turn = (cut['rOut'] - r) / plan['pitch']; q = turn / plan['turns']; slip = 360e-6 * turn * ppm + bend / 2 * np.sin(2 * np.pi * 1.1 * q + 1)
        ds = (a - spin - slip) % 360; ri = np.clip(((146 - r) / .1 - .5).round().astype(int), 0, v.shape[0] - 1); ai = (ds * 10 - .5).round().astype(int) % 3600
        V, K = v[ri, ai], code[ri, ai]; tr = (r - 58) / 89 * 8; ta = a / 360 * 48; tl = np.interp(V, LEV, np.arange(len(LEV))); L = np.zeros(len(r), np.float32); S = L.copy()
        for (w, m), (mean, var) in tabs.items():
            s = ((K % 4 == 1) == bool(w)) & ((K >= 4) == (m == 'vertical') if len(tabs) > 2 else True)
            pts = [tr[s], ta[s], tl[s]]; pad = lambda z: np.concatenate([z, z[:, :1]], 1); L[s] = ndimage.map_coordinates(pad(mean), pts, order=1); S[s] = ndimage.map_coordinates(pad(var), pts, order=1)
        px = 1 / (cam.k / cam.C[2]) / ss; looks = np.maximum(1, 2 * 1300 * px / (3.49 * r)) * max(1, px / plan['pitch'])
        L = np.maximum(0, L + rng.standard_normal(len(L)) * np.sqrt(S / looks)); g = np.full(n * n, np.nan, np.float32); g[ok.ravel()] = L; g = g.reshape(n, n)
        if ss == 2:
            z = np.nan_to_num(g).reshape(n // 2, 2, n // 2, 2).sum((1, 3)); c = np.isfinite(g).reshape(n // 2, 2, n // 2, 2).sum((1, 3)); g = np.where(c > 0, z / np.maximum(c, 1), np.nan)
        return g
    keep = O.groove_image; O.groove_image = fast
    try: img, cam = O.scene(O.Side(cut, tone_map=np.zeros((4, 4), np.float32), noise=np.zeros(8, np.float32)), li, 'black', size, ambient)
    finally: O.groove_image = keep
    return finish(img, cam, blur, tilt, exposure, grain, curve, quality, mirror, seed)


def finish(img, cam, blur=.8, tilt=(0, 0), exposure=.95, grain=.008, curve=1., quality=90, mirror=False, seed=1):
    size = img.shape[0]; img = img.astype(np.float32)
    if any(tilt):        # the phone not held level
        K = np.array([[cam.k, 0, size / 2], [0, cam.k, size / 2], [0, 0, 1]]); H = K @ cv2.Rodrigues(np.radians(np.array([tilt[0], tilt[1], 0.])))[0] @ np.linalg.inv(K); c = H @ [size / 2, size / 2, 1]; H = np.array([[1, 0, size / 2 - c[0] / c[2]], [0, 1, size / 2 - c[1] / c[2]], [0, 0, 1]]) @ H      # aimed back at the disc
        img = cv2.warpPerspective(img, H, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    if blur: img = cv2.GaussianBlur(img, (0, 0), blur)
    p = O.photograph(img, exposure, grain, seed).astype(np.float32) / 255
    if curve != 1: p = p ** (1 / curve) if curve < 0 else np.where(p < .5, .5 * (2 * p) ** curve, 1 - .5 * (2 - 2 * p) ** curve)
    if mirror: p = p[:, ::-1]
    ok, b = cv2.imencode('.jpg', (np.clip(p, 0, 1) * 255 + .5).astype(np.uint8)[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, quality]); return cv2.imdecode(b, 1)


class Wav(O.Side):
    """one direction of a WAV (lateral = (L+R)/2, vertical = (L-R)/2), on a platter that runs ppm fast"""
    def __init__(self, cut, path, mode, ppm=0.):
        super().__init__(cut, wav=path); import wave
        w = wave.open(path); ch = w.getnchannels(); a = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, ch).astype(np.float32); cut['mode'] = mode
        self.w = a[:, 0] if ch == 1 else (a[:, 0] + (a[:, 1] if mode == 'lateral' else -a[:, 1])) / 2; self.per /= 1 + ppm * 1e-6


def exact(plan, path, li=None, ppm=0., rough=.4, size=2000, stride=3, spin=0, **k):
    li = li or light(); f = O.groove_image; out = []
    cut = lambda: dict(O.CUT, lpi=plan['lpi'], rough=rough, velocity=10., riaa=True, rOut=plan['rOut'], rIn=plan['rIn'])
    import wave
    modes = ['lateral'] + (['vertical'] if wave.open(path).getnchannels() == 2 else [])
    def both(side, cam, l, m, *_, **__):
        out = [f(Wav(cut(), path, q, ppm), cam, l, m, stride, spin) for q in modes]
        if len(out) == 1: return out[0]
        s = Wav(cut(), path, 'lateral', ppm); s.w = np.zeros_like(s.w); return out[0] + out[1] - f(s, cam, l, m, stride, spin)
    O.groove_image = both
    try: img, cam = O.scene(O.Side(cut(), tone_map=np.zeros((4, 4), np.float32), noise=np.zeros(8, np.float32)), li, 'black', size)
    finally: O.groove_image = f
    return finish(img, cam, **k)
