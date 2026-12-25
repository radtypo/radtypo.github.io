#!/usr/bin/env python3
"""Which cover is cut into this disc?  One photo in, a ranked list of covers out.

  python3 scripts/groove/score.py photo.jpg --covers scripts/groove/page/covers [--json out.json]
  python3 scripts/groove/score.py lamp-left.jpg lamp-top.jpg --covers ...      # one disc, lamp moved

The first photo is always scored alone and is the main result; more photos add a "combined" one.

How it works
 1. find the rim, straighten the disc (perspective included) and unwrap it: 1 mm x 1 degree cells.
 2. take the log and remove, along the groove and across it, everything that changes slowly: the lamp's
    streak, rings, shading. Covers go through the engine's tone map and the same filter.
 3. compare every cover at every rotation, every twist and the same few guesses about where round the
    lamp's axis the picture shows and where it flips from dark-on-bright to bright-on-dark.
 4. do exactly the same with decoys: the same covers mirrored or cut up and shuffled, which are certainly
    not on the disc. How well the decoys do on this very photo is the null: the p-value is the chance
    that the best of all the covers would do this well if none of them were there.

Conventions (README.md): rotation is where the picture's top points in the photo, degrees anticlockwise
from up. Twist is how far the picture has turned at the innermost groove relative to the outermost,
anticlockwise positive (the platter ran fast: 245 degrees per 1000 ppm on a default side).
"""
import argparse, glob, json, os, sys, time
for _v in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ.setdefault(_v, '1')  # one thread per worker process
import numpy as np, cv2
from scipy import fft as sfft
from concurrent.futures import ProcessPoolExecutor

GEOM = dict(r_out=146.0, r_in=59.64, disc=150.5)  # mm: engine DEFAULTS, and a 12 inch blank's edge
NT = 360                 # angle cells
NF = 90                  # angular frequencies kept
TWIST, TWIST_STEP = 90.0, 3.0
RINGS = np.array([0, 1.5, 3, 5, 8, 12, 18, 30, 91.0])  # degrees either side of the lamp axis
EVEN = 0.4                # floor for evening out a cover's contrast, against its average
WHITEN = 1.0
KEEP_A, KEEP_R = 75.0, 0.75    # finest detail trusted: cycles per turn, share of the finest across the grooves
SCALES, SCALE_STEP = 3, 0.02  # the picture may be a little larger or smaller than planned (or the photo's rim misjudged)
DECOYS = 12
P_FOUND = 0.01


# ---------------------------------------------------------------- the engine's tone map, in numpy
def tone(bgr, n=512, style='fine', contrast=1.0, invert=False, blur=None):
    """Groove.tone from engine.js: square map of 0..1, 1 = loudest hiss."""
    H, W = bgr.shape[:2]; s = min(H, W); ox, oy = (W - s) / 2, (H - s) / 2
    g = (bgr.astype(np.float64) @ [.0722, .7152, .2126]) / 255
    I = np.zeros((H + 1, W + 1)); I[1:, 1:] = g.cumsum(0).cumsum(1); k = np.arange(n)
    x0 = np.floor(ox + k * s / n).astype(int); x1 = np.maximum(x0 + 1, np.floor(ox + (k + 1) * s / n).astype(int))
    y0 = np.floor(oy + k * s / n).astype(int); y1 = np.maximum(y0 + 1, np.floor(oy + (k + 1) * s / n).astype(int))
    g = (I[y1][:, x1] - I[y0][:, x1] - I[y1][:, x0] + I[y0][:, x0]) / ((y1 - y0)[:, None] * (x1 - x0)[None])
    b = blur if blur is not None else (n / 90 if style == 'bold' else .6)
    if b > 0:
        r = int(np.ceil(b * 3)); g = cv2.GaussianBlur(g, (2 * r + 1, 2 * r + 1), b, borderType=cv2.BORDER_REPLICATE)
    q = np.arange(n) - n / 2 + .5; srt = np.sort(g[np.hypot(q[None], q[:, None]) < n / 2]); m = len(srt)
    lo = srt[int(m * .02)]; hi = max(lo + 1e-3, srt[int(m * .98)])
    v = .5 * np.clip((g - lo) / (hi - lo), 0, 1) + .5 * np.searchsorted(srt, g) / m
    v = np.clip(.5 + (v - .5) * contrast, 0, 1)
    if style == 'bold': v = np.where(v < .42, 0, np.where(v < .68, .5, 1.))
    return (1 - v if invert else v).astype(np.float32)


def rows(g):
    return np.arange(np.ceil(g['r_in'] + 1), g['r_out'] - 1.0)


def polar_tone(t, g, scale=1.0):
    """tone map -> cells[r, a], a anticlockwise from the picture's top (engine.js `at`)."""
    n = t.shape[0]; r = rows(g)
    rr = (r[:, None] + (np.arange(3) - 1) / 3).ravel(); aa = np.arange(NT * 4) * 2 * np.pi / (NT * 4)
    k = rr[:, None] / g['r_out'] / 2 / scale
    m = cv2.remap(t, ((.5 - np.sin(aa) * k) * n - .5).astype(np.float32), ((.5 - np.cos(aa) * k) * n - .5).astype(np.float32),
                  cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return np.roll(m, 2, 1).reshape(len(r), 3, NT, 4).mean((1, 3))


# ---------------------------------------------------------------- finding the disc
def _boost(x, y, bx, by):
    """projective map of the unit disc onto itself moving its centre to (bx, by): perspective, once the rim is a circle."""
    b = np.hypot(bx, by)
    if b < 1e-6: return x, y
    cx, cy = bx / b, by / b; p, q = x * cx + y * cy, -x * cy + y * cx; w = 1 + b * p
    p, q = (p + b) / w, q * np.sqrt(1 - b * b) / w
    return p * cx - q * cy, p * cy + q * cx


class Pose:
    """disc (mm, angle anticlockwise from up in the photo) -> pixel"""
    def __init__(s, cx, cy, M, b=(0., 0.), scale=1.): s.cx, s.cy, s.M, s.b, s.scale = cx, cy, np.asarray(M, float), b, scale
    def px(s, r, a, g):
        k = np.asarray(r) / g['disc'] * s.scale
        x, y = _boost(-np.sin(a) * k, -np.cos(a) * k, *s.b)
        return (s.cx + s.M[0, 0] * x + s.M[0, 1] * y).astype(np.float32), (s.cy + s.M[1, 0] * x + s.M[1, 1] * y).astype(np.float32)
    def scaled(s, k): return Pose(s.cx * k, s.cy * k, s.M * k, s.b, s.scale)


def _sym(ell):
    """cv2 ellipse -> centre and the symmetric (rotation-free) matrix taking the unit circle to it"""
    (cx, cy), (d1, d2), ang = ell; t = np.radians(ang); R = np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])
    return cx, cy, R @ np.diag([d1 / 2, d2 / 2]) @ R.T


def _fit(pts, rng, tol, want, iters=80):
    """robust ellipse through rim points; returns ((cx,cy,M), inlier mask) or None"""
    best = None
    def resid(c, P):
        try: iv = np.linalg.inv(c[2])
        except np.linalg.LinAlgError: return np.full(len(P), 9.)
        return np.abs(np.linalg.norm((P - [c[0], c[1]]) @ iv.T, axis=1) - 1)
    def ok(c):
        s = np.linalg.eigvalsh(c[2]); return s[0] > 0 and s[0] / s[1] > .72 and .85 < np.sqrt(s[0] * s[1]) / want < 1.15
    for i in range(iters):
        q = pts[rng.choice(len(pts), 8, replace=False)]
        try: c = _sym(cv2.fitEllipseDirect(q.astype(np.float32)))
        except cv2.error: continue
        if not np.all(np.isfinite(c[2])) or not ok(c): continue
        m = resid(c, pts) < tol
        if best is None or m.sum() > best[1].sum(): best = (c, m)
    if best is None: return None
    c, m = best
    for _ in range(4):
        if m.sum() < 12: break
        c2 = _sym(cv2.fitEllipseDirect(pts[m].astype(np.float32)))
        if not np.all(np.isfinite(c2[2])) or not ok(c2): break
        m2 = resid(c2, pts) < tol
        if m2.sum() < m.sum() * .9: break
        c, m = c2, m2
    return c, m


def _grad(small):
    """per-channel gradients of a lightly smoothed log-ish image, normalised by local contrast"""
    f = np.log(small.astype(np.float32) + 12); f = cv2.GaussianBlur(f, (0, 0), 1.3)
    gx = cv2.Sobel(f, cv2.CV_32F, 1, 0, ksize=3) / 8; gy = cv2.Sobel(f, cv2.CV_32F, 0, 1, ksize=3) / 8
    j = (gx ** 2 + gy ** 2).argmax(2)[..., None]
    return np.take_along_axis(gx, j, 2)[..., 0], np.take_along_axis(gy, j, 2)[..., 0]


def find_disc(img, g):
    """-> Pose in full-size pixels, quality 0..1. Everything concentric (rim, label, grooves) votes for the centre."""
    k = 800 / max(img.shape[:2]); small = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    H, W = small.shape[:2]; m = min(H, W); gx, gy = _grad(small); mag = np.hypot(gx, gy); rng = np.random.default_rng(0)
    th = max(.012, np.percentile(mag, 80)); y, x = np.nonzero(mag > th)
    if len(x) > 40000: s = rng.choice(len(x), 40000, replace=False); x, y = x[s], y[s]
    ux, uy = gx[y, x] / mag[y, x], gy[y, x] / mag[y, x]; w = np.sqrt(np.minimum(mag[y, x], .3))
    pad = int(m * .25); acc = np.zeros(((H + 2 * pad) // 4 + 1, (W + 2 * pad) // 4 + 1), np.float32)
    for d in np.arange(.09 * m, .72 * m, 3):
        for sg in (-1, 1):
            X = ((x + sg * d * ux + pad) / 4).astype(int); Y = ((y + sg * d * uy + pad) / 4).astype(int)
            o = (X >= 0) & (Y >= 0) & (X < acc.shape[1]) & (Y < acc.shape[0])
            acc += np.bincount(Y[o] * acc.shape[1] + X[o], w[o] / d ** .5, acc.size).reshape(acc.shape)
    acc = cv2.GaussianBlur(acc, (0, 0), 1.2); acc -= cv2.GaussianBlur(acc, (0, 0), 12)
    cands = []
    for _ in range(6):
        i = int(acc.argmax()); cy, cx = divmod(i, acc.shape[1]); cands.append((cx * 4. - pad + 2, cy * 4. - pad + 2))
        cv2.circle(acc, (cx, cy), 6, -1e9, -1)
    A = np.arange(0, 360, 1.5) * np.pi / 180; ca, sa = np.cos(A), np.sin(A); R = np.arange(8, .95 * m, 1.)
    best = None
    for cx, cy in cands:
        X = (cx + ca[:, None] * R).astype(np.float32); Y = (cy + sa[:, None] * R).astype(np.float32)
        inside = (X >= 2) & (Y >= 2) & (X < W - 2) & (Y < H - 2)
        gr = np.abs(cv2.remap(gx, X, Y, 1) * ca[:, None] + cv2.remap(gy, X, Y, 1) * sa[:, None]) * inside
        hit = np.minimum(gr / .05, 1); n = np.maximum(inside.sum(0), 40)
        prof = cv2.dilate(hit, np.ones((1, 9), np.uint8)).sum(0) / n
        cand_r = [i for i in range(3, len(R) - 3) if R[i] > .24 * m and prof[i] == prof[max(0, i - 6):i + 7].max() and prof[i] > .35]
        # keep the best few, one per ~4% of radius
        keep = []
        for i in sorted(cand_r, key=lambda i: -prof[i]):
            if all(abs(R[i] / R[j] - 1) > .04 for j in keep): keep.append(i)
            if len(keep) == 7: break
        for i in keep:
            r0 = R[i]; j0, j1 = np.searchsorted(R, [r0 * .9, r0 * 1.1]); seg = gr[:, j0:j1]
            pts = []
            for a in range(len(A)):           # up to three edges on each ray
                s = seg[a]
                pk = np.nonzero((s[1:-1] >= s[:-2]) & (s[1:-1] > s[2:]) & (s[1:-1] > .015))[0] + 1
                for p in pk[np.argsort(-s[pk])[:3]]: pts.append((cx + ca[a] * R[j0 + p], cy + sa[a] * R[j0 + p]))
            if len(pts) < 60: continue
            pts = np.array(pts); f = _fit(pts, rng, .008, r0)
            if f is None: continue
            pose = Pose(f[0][0], f[0][1], f[0][2]); q = _quality(pose, gx, gy, g, W, H)
            if best is None or q[0] > best[0]: best = (q[0], pose, q[1])
    if best is None: return None, 0.
    pose = _refine(best[1], gx, gy, g)
    return pose.scaled(1 / k), float(best[2])


def _rays(pose, gx, gy, g, r, na=180):
    """gradient along the disc's own radius, at radii r (mm), signed; NaN outside the photo"""
    a = np.arange(na) * 2 * np.pi / na; X, Y = pose.px(r[None], a[:, None], g); X2, Y2 = pose.px(r[None] + .5, a[:, None], g)
    dx, dy = X2 - X, Y2 - Y; n = np.hypot(dx, dy) + 1e-9
    v = (cv2.remap(gx, X, Y, 1) * dx + cv2.remap(gy, X, Y, 1) * dy) / n
    v[(X < 2) | (Y < 2) | (X > gx.shape[1] - 3) | (Y > gx.shape[0] - 3)] = np.nan
    return v


def _coh(v):
    """how consistently the brightness steps the same way all round, per radius"""
    c = np.clip(v / .04, -1, 1); n = np.isfinite(c).sum(0); return np.abs(np.nansum(c, 0)) / np.maximum(n, 45)


def _quality(pose, gx, gy, g, W, H):
    r = np.arange(3, 1.12 * g['disc'], .75); v = _rays(pose, gx, gy, g, r); c = _coh(v)
    hits = np.nanmean(np.vstack([np.minimum(np.abs(np.nan_to_num(v)) / .04, 1), np.zeros((1, len(r)))]), 0)
    near = lambda lo, hi: c[(r >= lo) & (r <= hi)].max()
    rim = max(near(g['disc'] - 1.5, g['disc'] + 1.5), hits[np.abs(r - g['disc']) < 1.5].max())
    label = near(40, g['r_in'] + 3); outside = c[r > g['disc'] * 1.03].max()
    # between the dead wax and the last groove a record has no all-round edge; something else usually does
    mid = c[(r > g['r_in'] + 6) & (r < g['r_out'] - 6)].max()
    seen = np.isfinite(v[:, np.abs(r - g['disc']) < 1]).mean()
    size = np.sqrt(abs(np.linalg.det(pose.M))) / min(W, H)
    q = rim * (.4 + .6 * seen) + .9 * label - .5 * mid - .3 * outside + .3 * min(size, .5)
    return q, np.clip((rim * .5 + label * .5) * (.4 + .6 * seen), 0, 1)


def _centre(pose, gx, gy, g):
    """perspective: move the centre until label, dead wax and spindle hole are rings"""
    ri = np.arange(.13, .52, .005) * g['disc'] * pose.scale; one = Pose(pose.cx, pose.cy, pose.M)
    def f(b): one.b = b; return float((_coh(_rays(one, gx, gy, g, ri, 120)) ** 2).sum())
    best = (f((0., 0.)) * 1.02, 0., 0.)
    for st, n in ((.012, 5), (.004, 3), (.0015, 3)):
        _, x0, y0 = best
        for i in range(-n, n + 1):
            for j in range(-n, n + 1):
                b = (x0 + i * st, y0 + j * st)
                if np.hypot(*b) < .12: best = max(best, (f(b), *b))
    pose.b = best[1:]; return pose


def _scale(pose, gx, gy, g):
    """the ring fitted may be the blank's edge or the first groove, a few percent apart: see which reading puts
    steps in brightness at the edge, the first groove and the last groove, and nothing just outside"""
    one = Pose(pose.cx, pose.cy, pose.M, pose.b); r = np.arange(30, g['disc'] * 1.09, .25); v = _rays(one, gx, gy, g, r)
    n = np.maximum(np.isfinite(v).sum(0), 45); c = np.abs(np.nansum(np.clip(v, -.15, .15), 0)) / n; c = c * _coh(v)
    c = np.sqrt(np.minimum(c / .05, 2)); lead = g['disc'] / g['r_out']
    def at(x): return (c * np.exp(-(r - x) ** 2 / 2 / .8 ** 2)).max()
    def fit(k): return at(g['disc'] * k) + .6 * at(g['r_out'] * k) + .6 * at(g['r_in'] * k) - .6 * c[r > g['disc'] * k * 1.02].max(initial=0)
    t = np.arange(.985, 1.0151, .0025); ks = np.concatenate([t, t * lead, t / lead])
    pose.scale = float(ks[int(np.argmax([fit(k) - 4 * min(abs(k - 1), abs(k - lead), abs(k - 1 / lead)) for k in ks]))])
    return pose     # one mm on the disc is `scale` mm on the fitted ellipse


def _refit(pose, gx, gy, g, tol):
    """fit the edge again, using only edges close to where it should be"""
    r = g['disc'] * np.arange(1 - tol, 1 + tol, .0012); na = 360; a = np.arange(na) * 2 * np.pi / na
    v = np.nan_to_num(_rays(pose, gx, gy, g, r, na)); sg = np.sign(np.clip(v, -.05, .05).sum()); v = np.maximum(v * (sg or 1), 0)
    j = v.argmax(1); ok = (v.max(1) > .015) & (j > 0) & (j < len(r) - 1)
    if ok.sum() < 80: return pose
    X, Y = pose.px(r[j], a, g); f = _fit(np.stack([X, Y], 1)[ok], np.random.default_rng(1), .004, np.sqrt(abs(np.linalg.det(pose.M))) * pose.scale, 60)
    if f is None or f[1].sum() < .5 * ok.sum() or f[1].sum() < 60: return pose
    return Pose(f[0][0], f[0][1], f[0][2], pose.b)


def _refine(pose, gx, gy, g):
    pose = _scale(_centre(pose, gx, gy, g), gx, gy, g)
    for tol in (.03, .015): pose = _refit(pose, gx, gy, g, tol)
    return _centre(pose, gx, gy, g)


# ---------------------------------------------------------------- photo -> cells
def _hp_matrix(n, s, step=1.0):
    d = (np.arange(n)[:, None] - np.arange(n)[None]) * step; w = np.exp(-d ** 2 / 2 / s ** 2); return np.eye(n) - w / w.sum(1, keepdims=True)


R_HP, A_HP = 14.0, 14.0     # mm across the grooves, degrees along them: slower changes are lighting


def _a_gain():
    f = np.arange(NT // 2 + 1); return 1 - np.exp(-(2 * np.pi * f / NT * A_HP) ** 2 / 2)


def _wblur(x, w, sr, sa):
    """weighted gaussian blur, wrapping round the angle"""
    p = int(4 * sa) + 1
    def b(z): z = cv2.copyMakeBorder(z.astype(np.float32), 0, 0, p, p, cv2.BORDER_WRAP); return cv2.GaussianBlur(z, (0, 0), sigmaX=sa, sigmaY=sr, borderType=cv2.BORDER_REPLICATE)[:, p:-p]
    return b(x * w) / np.maximum(b(w), 1e-3)


def unwrap(img, pose, g, scale=1.0):
    """photo -> cells of log brightness `lg`, weight `w` (0 = clipped or outside the photo) and plain brightness `light`"""
    r = rows(g); ur, ua = 4, 4
    rr = (r[:, None] + (np.arange(ur) - (ur - 1) / 2) / ur).ravel() * scale; aa = (np.arange(NT * ua) - (ua - 1) / 2) * 2 * np.pi / (NT * ua)
    pxmm = np.sqrt(abs(np.linalg.det(pose.M))) / g['disc']; f = img.astype(np.float32)
    if pxmm > 6: k = 6 / pxmm; f = cv2.resize(f, None, fx=k, fy=k, interpolation=cv2.INTER_AREA); pose = pose.scaled(k)
    X, Y = pose.px(rr[:, None], aa[None], g)
    ok = ((X > 1) & (Y > 1) & (X < f.shape[1] - 2) & (Y < f.shape[0] - 2)).astype(np.float32)
    c = cv2.remap(f, X, Y, cv2.INTER_LINEAR)
    clipped = (c.min(2) > 250)
    lin = (c / 255) ** 2.2
    cell = lambda z: z.reshape(len(r), ur, NT, ua).mean((1, 3))
    good = cell(ok * ~clipped); ok = cell(ok)
    v = np.stack([cell(lin[..., i]) for i in range(3)], -1); light = v.mean(-1)
    lg = np.log(v + .004).mean(-1); w = np.where((good > .7) & (ok > .95), 1., 0.).astype(np.float32)
    return dict(lg=lg.astype(np.float32), w=w, light=np.where(ok > .5, light, np.nan))


def flatten(u):
    """take out slow changes along the groove, then across it, and even out the contrast"""
    d, w = u['lg'], u['w']; d = np.where(w > 0, d, _wblur(d, w, 6, 6))      # clipped cells must not leak
    d = np.fft.irfft(np.fft.rfft(d, axis=1) * _a_gain(), NT, axis=1); d = _hp_matrix(len(d), R_HP) @ d
    s = np.sqrt(_wblur(d ** 2, w, 9, 5)) + 1e-4
    return (np.clip(d / s, -3, 3) * w).astype(np.float32)


def lamp_axis(light, r):
    """angle (cells) of the bright streak on each side of the centre, as a line in radius: two (nr,) arrays"""
    L = np.log(light + .01); L = L - np.nanmedian(L, 1, keepdims=True); L = np.nan_to_num(L)
    p = L.mean(0); sm = lambda z, s: np.fft.irfft(np.fft.rfft(z) * np.exp(-(2 * np.pi * np.arange(NT // 2 + 1) / NT * s) ** 2 / 2), NT)
    q = sm(p, 6); two = q + np.roll(q, -NT // 2); a0 = int(two[:NT // 2].argmax()); out = []
    for side in (a0, a0 + NT // 2):
        off = np.arange(-25, 26); pr = q[(side + off) % NT]; c = side + off[pr.argmax()] if q.max() - np.median(q) > 0 else side
        xs, ys, ws = [], [], []
        for b in np.array_split(np.arange(len(r)), 5):
            z = np.exp(np.clip(sm(L[b].mean(0), 2.5), -3, 3)); o = np.arange(-14, 15); z = z[(int(c) + o) % NT]; z = np.maximum(z - (z.min() + .5 * (z.max() - z.min())), 0) + 1e-6
            xs.append(r[b].mean()); ys.append((z * o).sum() / z.sum()); ws.append(1.)
        k, m = np.polyfit(xs, ys, 1); k = np.clip(k, -.08, .08); m = np.mean(ys) - k * np.mean(xs); out.append(c + m + k * r)
    return out


def zones(light, r):
    """cells -> which band of angle from the lamp axis they are in, (K, nr, NT) of 0/1"""
    ax = lamp_axis(light, r); a = np.arange(NT)[None]
    d = np.min([np.abs((a - x[:, None] + NT / 2) % NT - NT / 2) for x in ax], 0) * (r[:, None] / 105) ** .7
    return np.stack([(d >= lo) & (d < hi) for lo, hi in zip(RINGS[:-1], RINGS[1:])]).astype(np.float32)


def hypotheses():
    """(sign and weight for each zone): which zones carry picture, and where it flips"""
    K = len(RINGS) - 1; H = []
    for hi in (3, 4, 5, 6, 8):
        for lo in (0, 2):
            for flip in [None] + list(range(max(lo + 1, 1), min(hi, 5))):
                v = np.zeros(K); v[lo:hi] = 1
                if flip is not None: v[:flip] *= -1
                H.append(v)
    return np.unique(np.array(H, np.float32), axis=0)


# ---------------------------------------------------------------- comparing
_S = {}


def _coarse(x):
    """sums over blocks of 4 mm x 4 cells"""
    n = x.shape[-2] // 4 * 4; return x[..., :n, :].reshape(*x.shape[:-2], n // 4, 4, x.shape[-1] // 4, 4).sum((-3, -1))


def _whiten(photos):
    """what in these photos is mostly swirl and shading? Turn down the coarseness that dominates them (along the
    groove: a gain per frequency; across: a matrix), for photo and covers alike: the matched filter for coloured noise"""
    nr = photos[0]['d'].shape[0]; f = np.arange(NT // 2 + 1); pa = pr = 0
    for p in photos:
        d = p['d']; pa = pa + (np.abs(np.fft.rfft(d, axis=1)) ** 2).mean(0) / len(photos)
        pr = pr + (np.abs(np.fft.rfft(np.concatenate([d, d[::-1]]), axis=0)) ** 2).mean(1) / len(photos)
    def gain(p, keep):
        k = np.log(np.arange(len(p)) + 1.); w = np.exp(-(k[:, None] - k[None]) ** 2 / 2 / .25 ** 2); w[:, 0] = 0
        q = np.exp((w * np.log(p + 1e-9)).sum(1) / w.sum(1)); return (q / q.max() + .01) ** (-WHITEN / 2) * np.exp(-(np.arange(len(p)) / keep) ** 4)
    ga = gain(pa, KEEP_A); g = gain(pr, KEEP_R * nr); n = 2 * nr; imp = np.fft.irfft(g, n); i = np.arange(nr)
    return ga / ga[1:].max(), imp[np.abs(i[:, None] - i[None])] + imp[(i[:, None] + i[None] + 1) % n]


def _init(photos, g, twists):
    try:  # keep freed memory: the same large arrays are needed for every template
        import ctypes; m = ctypes.CDLL(None); m.mallopt(-3, 1 << 30); m.mallopt(-1, 1 << 30)
    except Exception: pass
    r = rows(g); f = np.arange(NF); u = (g['r_out'] - r) / (g['r_out'] - g['r_in'])
    _S.update(r=r, H=hypotheses(), hp=_hp_matrix(len(r), R_HP).astype(np.float32), ag=_a_gain()[:NF].astype(np.float32), tw=twists,
              # picture seen at angle a came from a - twist*u
              ph=np.exp(-1j * np.radians(twists)[:, None, None] * u[None, :, None] * f[None, None]).astype(np.complex64), P=[], use=[])
    ga, gr = _whiten(photos); _S['ag'] = _S['ag'] * ga[:NF].astype(np.float32); _S['hp'] = (gr @ _S['hp']).astype(np.float32)
    for p in photos:
        d = gr @ np.fft.irfft(np.fft.rfft(p['d'], axis=1) * ga, NT, axis=1); d = d / d.std() * p['w']
        z = p['zones']; dk = np.fft.rfft(d[None] * z, axis=2)[..., :NF].astype(np.complex64)
        wk = np.fft.rfft(_coarse(p['w'][None] * z), axis=2).astype(np.complex64)  # where there is anything to compare
        # guesses that rest on almost no cells (a streak burnt out to white, say) are not used
        area = (p['w'][None] * z).sum((1, 2)); _S['use'].append(np.abs(_S['H']) @ area > .02 * p['w'].size)
        _S['P'].append((dk.transpose(2, 1, 0), wk.transpose(2, 1, 0)))


def _cells(t):
    """one template -> its score surfaces. t: polar tone (nr, NT)"""
    T = np.fft.rfft(t, axis=1)[:, :NF].astype(np.complex64) * _S['ag']; nt = len(_S['tw']); nr = len(_S['r'])
    A = (T[None] * _S['ph']).transpose(1, 0, 2).reshape(nr, -1)
    A = (_S['hp'] @ A.view(np.float32).reshape(nr, -1)).view(np.complex64).reshape(nr, nt, NF)
    A = A.transpose(1, 0, 2); x = sfft.irfft(A, NT // 2, axis=2); c = 1 / (np.sqrt(np.vdot(x, x) / x.size) + 1e-9)
    x *= c; x *= x; np.minimum(x, 25, out=x)            # squared template, in the same blocks as _coarse
    n4 = nr // 4; e = x[:, :n4 * 4].reshape(nt, n4, 4, -1).sum(2); e = e[..., ::2] + e[..., 1::2]
    E = np.conj(sfft.rfft(e, axis=2)).transpose(2, 0, 1); A = np.conj(A).transpose(2, 0, 1) * c     # (frequency, twist, r)
    out = []
    for dk, wk in _S['P']:
        n = sfft.irfft(np.matmul(A, dk).transpose(2, 1, 0), NT, axis=2)                 # (zone, twist, rotation)
        q = sfft.irfft(np.matmul(E, wk).transpose(2, 1, 0), NT, axis=2) * (NT / (NT // 4)) / 2
        out.append((n, np.maximum(q, 0)))
    return out


def _score(arg):
    """one picture (all its styles) against every photo -> key, best score per photo and guess about the light,
    where each was, and the best per guess for all photos together (one twist, any rotation in each)"""
    key, ts = arg; H = _S['H']; P = len(_S['P']); best = np.zeros((P, len(H))); where = np.zeros((P, len(H), 4)); both = np.zeros(len(H))
    for si, (style, t) in enumerate(ts):
        by_twist = 0
        for i, (N, Q) in enumerate(_cells(t)):
            N = np.tensordot(H, N, 1); Q = np.tensordot(np.abs(H), Q, 1); flat = Q.reshape(len(H), -1)
            # correlation over the energy the cover has there; the floor stops empty places scoring by luck
            Q += .35 * np.median(flat[:, ::7], 1)[:, None, None] + 1e-6; z = N / np.sqrt(Q)
            z /= np.sqrt(np.einsum('ijk,ijk->i', z, z) / z[0].size)[:, None, None] + 1e-6
            m = np.abs(z).reshape(len(H), -1) * _S['use'][i][:, None]; j = m.argmax(1); by_twist = by_twist + m.reshape(z.shape).max(2)
            for h in np.nonzero(m[np.arange(len(H)), j] > best[i])[0]:
                best[i, h] = m[h, j[h]]; where[i, h] = [np.sign(z[h].flat[j[h]]), _S['tw'][j[h] // NT], (j[h] % NT) * 360 / NT, si]
        both = np.maximum(both, by_twist.max(1))
    return key, best, where, both


def even(t):
    """the same evening-out of contrast the photo gets, so a cover isn't judged on one bright corner"""
    d = np.fft.irfft(np.fft.rfft(t, axis=1) * _a_gain(), NT, axis=1); d = _hp_matrix(len(d), R_HP) @ d
    v = _wblur(d ** 2, np.ones_like(d), 9, 5); return np.clip(d / np.sqrt(v + (EVEN ** 2) * v.mean()), -4, 4)


def _tmpl(arg):
    f, g, styles, K = arg; name = os.path.splitext(os.path.basename(f))[0]; im = cv2.imread(f); out = []
    if im is None: return out
    rng = np.random.default_rng(len(name)); T = {s: tone(im, style=s) for s in styles}; n = next(iter(T.values())).shape[0]
    ks = [1 + SCALE_STEP * (i - (SCALES - 1) / 2) for i in range(int(SCALES))]; every = lambda f: [((s, k), even(polar_tone(f(T[s]), g, k))) for s in styles for k in ks]
    out.append(((name, 0), every(lambda t: t)))
    for k in range(1, int(K) + 1):       # decoys: the cover mirrored and slid sideways, so its texture is there but never in the right place
        sh = (0, 0) if k == 1 else tuple(int(v) for v in rng.integers(n // 6, 5 * n // 6, 2))
        out.append(((name, k), every(lambda t: np.ascontiguousarray(np.roll(t[:, ::-1], sh, (0, 1))))))
    return out


def templates(folder, g=GEOM, styles=('fine', 'bold'), jobs=None):
    files = sorted(f for f in glob.glob(os.path.join(folder, '*')) if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')))
    if len(files) < 2: raise SystemExit(f'need at least two covers in {folder}')
    with ProcessPoolExecutor(jobs or os.cpu_count()) as ex: return [t for ts in ex.map(_tmpl, [(f, g, styles, DECOYS) for f in files]) for t in ts]


def gumbel_p(x, null):
    """chance one wrong picture scores x or more, from a Gumbel fitted to the decoys' scores (robust to a few odd ones)"""
    q = np.sort(null); n = len(q); pp = (np.arange(n) + .5) / n; m = (pp > .1) & (pp < .9)
    b, a = np.polyfit(-np.log(-np.log(pp[m])), q[m], 1); b = max(b, .05)
    return float(-np.expm1(-np.exp(-(np.asarray(x) - a) / b)))


def verdict(names, M, where=None):
    """M[cover, 0 = itself / 1.. = its decoys, guess about the light] = best score"""
    hs = np.nonzero((M > 0).all((0, 1)))[0]
    if len(hs) == 0: return dict(found=False, error='nothing but burnt-out or missing grooves in the photo')
    M = M[:, :, hs]; n, K = M.shape[0], M.shape[1] - 1; X = M[:, 1:]; mid = X.mean((0, 1)); own = K / (K + 3.)
    # a busy cover, or a narrow strip, scores higher on anything: take off what each usually gets on this photo
    # (its decoys' average, pulled towards all covers' average), and for a decoy leave itself out
    z = M[:, 0] - (own * X.mean(1) + (1 - own) * mid)
    o1 = (K - 1) / (K + 2.); loo = X - (o1 * (X.sum(1, keepdims=True) - X) / (K - 1) + (1 - o1) * mid)
    sd = loo.std((0, 1)); z = z / sd; loo = loo / sd; hb = z.argmax(1); z = z.max(1); null = loo.max(2).ravel()
    order = np.argsort(-z); p1 = [gumbel_p(z[i], null) for i in order]; p = float(-np.expm1(n * np.log1p(-min(p1[0], 1 - 1e-12))))
    top = names[order[0]]; out = dict(found=bool(p < P_FOUND), pick=top if p < P_FOUND else None, best_guess=top, p_value=p, margin=float(z[order[0]] - z[order[1]]))
    if where is not None:
        i = order[0]; hi = hs[hb[i]]; sign, tw, rot, si = where[i, hi]; h = hypotheses()[hi] * sign; nz = np.nonzero(h)[0]; mixed = (h > 0).any() and (h < 0).any()
        out.update(rotation_deg=float(rot), twist_deg=float(tw), style=('fine', 'bold')[int(si) // int(SCALES)], picture_scale=round(1 + SCALE_STEP * (int(si) % int(SCALES) - (SCALES - 1) / 2), 3), shows_within_deg=float(RINGS[nz[-1] + 1]),
                   polarity=('light and dark as on the cover' if h[nz[-1]] > 0 else 'light and dark swapped') + (', the other way round near the streak' if mixed else ''))
    out['ranking'] = [dict(cover=names[i], score=round(float(z[i]), 3), p=q) for i, q in zip(order, p1)]
    out['null_scores'] = [round(float(v), 3) for v in np.sort(null)]
    return out


def ready(u, g):
    u['d'] = flatten(u); u['zones'] = zones(u['light'], rows(g)); return u


def prepare(img, g):
    pose, q = find_disc(img, g)
    if pose is None: return None
    u = unwrap(img, pose, g); u.update(pose=pose, quality=q); return ready(u, g)


def score(imgs, tmpl, g=GEOM, twist=TWIST, jobs=None):
    return compare([prepare(im, g) for im in imgs], tmpl, g, twist, jobs)


def compare(ph, tmpl, g=GEOM, twist=TWIST, jobs=None):
    if ph[0] is None: return dict(found=False, error='no disc found')
    ph = [p for p in ph if p is not None]; args = (ph, g, np.arange(-twist, twist + 1e-6, TWIST_STEP) if twist > 0 else np.zeros(1))
    if jobs == 1: _init(*args); res = [_score(t) for t in tmpl]
    else:
        with ProcessPoolExecutor(jobs or os.cpu_count(), initializer=_init, initargs=args) as ex: res = list(ex.map(_score, tmpl, chunksize=5))
    names = [r[0][0] for r in res if r[0][1] == 0]; n = len(names); K = len(res) // n; c = ph[0]['pose']; x, y = c.px(0., 0., g)
    M = np.array([r[1] for r in res]).reshape(n, K, len(ph), -1); W = np.array([r[2] for r in res]).reshape(n, K, len(ph), -1, 4)
    out = verdict(names, M[:, :, 0], W[:, 0, 0])
    out['disc'] = dict(centre=[float(x), float(y)], radius_px=float(np.sqrt(abs(np.linalg.det(c.M))) * c.scale), quality=round(ph[0]['quality'], 3))
    if len(ph) > 1: out['combined'] = verdict(names, np.array([r[3] for r in res]).reshape(n, K, -1)); out['combined']['photos'] = len(ph)
    return out


# ---------------------------------------------------------------- command line
def text(r, name=''):
    if 'error' in r: return f'{name}: {r["error"]}'
    c = 'less than 1 in a million' if r['p_value'] < 1e-6 else f'{r["p_value"]:.2g}'
    L = [f'{name}: {r["pick"]}' if r['found'] else f'{name}: no picture found (nearest by luck: {r["best_guess"]})', f'  chance of a match this good if none of these covers is there: {c}']
    if 'rotation_deg' in r and r['found']:
        L.append(f'  picture top points {r["rotation_deg"]:.0f} degrees anticlockwise from up in the photo; twist rim to centre {r["twist_deg"]:+.0f} degrees; {r["polarity"]}; cut style closest to {r["style"]}')
    return '\n'.join(L + [f'  {i + 1:2d}. {x["cover"]:52s} {x["score"]:6.2f}   p {x["p"]:.2g}' for i, x in enumerate(r['ranking'][:5])])


def main():
    here = os.path.dirname(os.path.abspath(__file__)); p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('photos', nargs='+'); p.add_argument('--covers', default=os.path.join(here, 'page', 'covers')); p.add_argument('--json', help='write everything here (- for the screen)')
    p.add_argument('--twist', type=float, default=TWIST, help='largest twist tried, degrees rim to centre, either way (default %(default)s)')
    p.add_argument('--r-out', type=float, default=GEOM['r_out'], help='first picture groove, mm'); p.add_argument('--r-in', type=float, default=GEOM['r_in'], help='last picture groove, mm')
    p.add_argument('--disc', type=float, default=GEOM['disc'], help="the blank's radius, mm (12 inch: 150.5)"); p.add_argument('--jobs', type=int, default=os.cpu_count())
    p.add_argument('--show', help='save the photo with the rings it found drawn on, to check by eye'); a = p.parse_args(); t = time.time()
    g = dict(r_out=a.r_out, r_in=a.r_in, disc=a.disc); imgs = [cv2.imread(f) for f in a.photos]
    for f, im in zip(a.photos, imgs):
        if im is None: raise SystemExit(f'cannot read {f}')
    ph = [prepare(im, g) for im in imgs]
    if a.show and ph[0] is not None:
        v = imgs[0].copy(); w = np.linspace(0, 2 * np.pi, 400)
        for r in (g['disc'], g['r_out'], g['r_in']): cv2.polylines(v, [np.stack(ph[0]['pose'].px(np.full(400, r), w, g), 1).round().astype(int)], True, (0, 255, 0), max(1, v.shape[1] // 800))
        cv2.imwrite(a.show, v)
    r = compare(ph, templates(a.covers, g, jobs=a.jobs), g, a.twist, a.jobs); r['photo'] = a.photos[0]; r['twist_searched_deg'] = a.twist; r['seconds'] = round(time.time() - t, 1)
    if a.json == '-': print(json.dumps(r, indent=1)); return
    print(text(r, a.photos[0]))
    if 'combined' in r: print(text(r['combined'], f'{r["combined"]["photos"]} photos together (extra, not the main result)'))
    if a.json: open(a.json, 'w').write(json.dumps(r, indent=1))


if __name__ == '__main__': main()
