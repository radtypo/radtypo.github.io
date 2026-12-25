#!/usr/bin/env python3
"""Read a photo of the test disc (make_test.js) and say what to do next.

  python3 scripts/groove/read_test.py photo.jpg [--json next.json]           a disc cut from the mono file
  python3 scripts/groove/read_test.py photo.jpg --file stereo                 ... from the stereo file
  python3 scripts/groove/read_test.py photo.jpg --plan test.json              if the file was made with options (test.json is written beside it)
  python3 scripts/groove/read_test.py --diagram layout.png [--file stereo]    what is where on the disc

Verdicts: fine (a detailed cover should work), bold (only big plain shapes), stop (this lathe's hiss doesn't show, or it can't keep
time), can't tell (the photo isn't good enough; it says why). The photo: photo-sheet.md. Needs node for the layout, unless --plan.

What it does: finds the disc (score.py), unwraps it, slides the known layout over it at every turn, twist and mirror image, then compares
each patch with the smooth groove right beside it. Nothing is read off absolute brightness, so exposure and shading matter little.
Contrast here is (smooth - hiss) / (smooth + hiss) in linear light: 0.33 means smooth is twice as bright. Positive: hiss is the dark one."""
import argparse, glob, json, os, subprocess, sys
import cv2, numpy as np
from scipy import ndimage
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import score as S

SHOWS, BOLD, FINE = .08, .15, .33          # contrast: can be measured; 1.35 to 1, big shapes read; 2 to 1, tones read. OUR CHOICES, no disc has been cut
BEND_FINE, BEND_BOLD = 2.5, 8.0            # degrees of wander no single speed setting can fix, as speed.py
FINE_MM, BOLD_MM = 1.0, 3.0                # smallest line that must survive
MAX_TWIST = 220                            # degrees, about 1000 ppm


# ---------------------------------------------------------------- the disc's layout
def load_plan(path=None):
    if path: return json.load(open(path))
    try: return json.loads(subprocess.run(['node', os.path.join(HERE, 'make_test.js'), '--plan', '-'], capture_output=True, check=True).stdout)
    except (OSError, subprocess.CalledProcessError): raise SystemExit('Could not run node to get the layout: give --plan test.json (make_test.js writes it beside the WAV).')


def cover_tone(path, r, a):
    """engine.js tone at radius r (mm, 146 layout), angle a (degrees anticlockwise from 12)"""
    t = S.tone(cv2.imread(path), invert=True); n = t.shape[0]; k = r / 146 / 2; x = np.radians(a)
    return cv2.remap(t, ((.5 - np.sin(x) * k) * n - .5).astype(np.float32), ((.5 - np.cos(x) * k) * n - .5).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


_cache = {}
def design(plan, stereo, dr=.1, na=3600):
    """polar picture of what was cut: v (cm/s peak at --top 10), code (signal, +4 if vertical). Row 0 is the rim, columns run anticlockwise from 12"""
    key = (stereo, dr, na, plan['cover'], plan['top']);
    if key in _cache: return _cache[key]
    r = 146 - (np.arange(int(round(86.36 / dr))) + .5) * dr; a = (np.arange(na) + .5) * 360 / na; v = np.zeros((len(r), na), np.float32); code = np.zeros((len(r), na), np.uint8)
    row = lambda i: slice(np.searchsorted(-r, -i['r1']), np.searchsorted(-r, -i['r0'])); col = lambda i: slice(np.searchsorted(a, i['a0']), np.searchsorted(a, i['a1'])); f = 10 ** (plan['floorDb'] / 20)
    for i in plan['items']:
        w = row(i), col(i); v[w] = i['v']; code[w] = i['sig'] + 4 * (stereo and i['vert'])
        if i['kind'] == 'cover': v[w] *= f + (1 - f) * cover_tone(plan.get('cover_path') or os.path.join(HERE, '../../images', plan['cover']), r[w[0], None] + 0 * a[None, w[1]], a[None, w[1]] + 0 * r[w[0], None])
    s = plan['spoke']; k = np.round(a / 30); d = np.abs(a - 30 * k); half = np.where(k % 12 == 0, s['heavy'], s['width']) / 2; on = (r <= s['r1']) & (r > s['r0']); lev = np.select([r > q[0] for q in s['steps']], [q[1] for q in s['steps']])
    for i in np.nonzero(on)[0]:
        v[i, d < half + s['guard']] = 0; v[i, d < half] = lev[i]; code[i, d < half + s['guard']] = 4 * (stereo and int((s['r1'] - r[i]) // s['dash']) % 2 == 1)
    _cache[key] = dict(v=v, code=code, r=r, a=a); return _cache[key]


# ---------------------------------------------------------------- photo -> polar
def linear(img):
    c = img.astype(np.float32) / 255; return np.where(c < .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4).mean(2)


def sample(lin, pose, r, a):
    """r (mm, on the disc) and a (degrees) are arrays of one shape; outside the photo is nan"""
    X, Y = pose.px(r, np.radians(a), S.GEOM); p = cv2.remap(lin, X, Y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=float('nan')); return p


def quality(img, lin, pose, plan):
    """what can be judged before anything on the disc is recognised"""
    px = float(np.sqrt(abs(np.linalg.det(pose.M))) / S.GEOM['disc']); a = np.arange(0, 360, .5); ring = lambda r0, r1, n=12: sample(lin, pose, np.linspace(r0, r1, n)[:, None] + 0 * a[None], a[None] + np.zeros((n, 1)))
    g = ring(plan['rIn'] + 3, plan['rOut'] - 3, 120); bare = np.nanmedian(ring(147.6, 149.4)); med = np.nanmedian(ndimage.uniform_filter1d(np.nan_to_num(g), 60, axis=1, mode='wrap'), 0)
    out = dict(px_per_mm=round(px, 2), inside=float(np.isfinite(g).mean()), clipped=float((g > .97).mean()), level=float(np.nanmedian(g)), lit=float(np.nanmedian(g) / max(bare, 1e-4)), even=float(np.percentile(med, 5) / max(np.percentile(med, 95), 1e-6)))
    # sharpness: how many pixels the sharpest of the disc's own circular edges takes to change
    w = []
    for r0 in (150.5, 146., 59.64, 50.):
        rr = r0 + np.arange(-2.5, 2.5, .25 / px); p = sample(lin, pose, rr[:, None] + 0 * a[None, ::6], a[None, ::6] + 0 * rr[:, None]); p = np.sqrt(np.maximum(p, 0))
        d = ndimage.gaussian_filter1d(p, 1, axis=0); step = np.abs(np.nanmean(d[-4:], 0) - np.nanmean(d[:4], 0)); s = np.nanmax(np.abs(np.diff(d, axis=0)), 0) / .25; ok = step > .05
        if ok.mean() > .5: w.append(float(np.median(step[ok] / s[ok])))
    out['blur_px'] = round(min(w), 2) if w else None
    return out


# ---------------------------------------------------------------- sliding the layout over the photo
def flat(p, na, deg=12.):
    """log brightness with slow changes round the disc taken out, each row to unit size"""
    w = int(deg * na / 360) * 2 + 1; m = ndimage.uniform_filter1d(p, w, axis=1, mode='wrap'); s = np.sqrt((p - m) ** 2).mean(1, keepdims=True); return (p - m) / np.maximum(s, 1e-6), s


def template(plan, stereo, dr, na):
    D = design(plan, stereo); dark = lambda v, c: 1 - 1 / (1 + (v / np.where(c >= 4, 1.5, 4.)) ** 1.5); t = dark(D['v'], D['code']).astype(np.float32); kr, ka = int(round(dr / .1)), 3600 // na
    n = t.shape[0] // kr; t = t[:n * kr].reshape(n, kr, na, ka).mean((1, 3)); return t, D['r'][:n * kr].reshape(n, kr).mean(1)


def edges(p):
    """where brightness changes, whichever way: still works when the lamp turns some directions dark-on-bright and others bright-on-dark"""
    return np.log(np.hypot(ndimage.sobel(p, 0), ndimage.sobel(p, 1, mode='wrap')) + .05)


def register(lin, pose, plan, stereo, fit=(0., 1.)):
    """Slide the layout over the photo: every rotation, twist and hand, then follow the wander band by band. Done twice, by dark and light
    and by edges only. 'seen' is the match (1 = perfect), 'margin' how much more that is than the best wrong one (blank discs: under 0.01). slip: degrees anticlockwise at radius r."""
    c = [m for e in (False, True) for m in _register(lin, pose, plan, stereo, fit, e)]; best = max(c, key=lambda m: m['seen'] / m['far'] * (m['covered'] + .1))
    other = max([m['seen'] for m in c if m['by'] == best['by'] and m['mirror'] != best['mirror']]); best['margin'] = best['seen'] - max(best['far'], other); return best


def _register(lin, pose, plan, stereo, fit, edge):
    dr, na = .4, 720; T, r = template(plan, stereo, dr, na); turn = (146 - r) / 86.36; use = r < 145; zoom = (plan['rOut'] - plan['rIn']) / 86.36
    a = np.arange(na) * 360 / na; P = sample(lin, pose, fit[0] + fit[1] * (plan['rOut'] - (146 - r[:, None]) * zoom) + 0 * a[None], a[None] + 0 * r[:, None]); P = np.log(np.nan_to_num(np.maximum(P, 0)) + .003)
    P = ndimage.gaussian_filter(P, (.6, .5), mode=('nearest', 'wrap'))
    if edge: P, T = edges(P), edges(T)
    Z = np.clip(flat(P, na)[0], -4, 4) * use[:, None]; U = flat(T, na)[0] * (use * np.minimum(1, T.std(1) / .2))[:, None]; Z /= np.sqrt((Z ** 2).sum()) + 1e-9; U /= np.sqrt((U ** 2).sum())
    k = np.arange(na // 2 + 1); FU = np.fft.rfft(U, axis=1).conj() * np.exp(1j * np.radians(k * a[1] / 2)); tw = np.arange(-MAX_TWIST, MAX_TWIST + .1, 1.)
    st = np.exp(1j * np.radians(np.outer(turn, k))); out = []
    for mirror in (False, True):
        Q = np.roll(Z[:, ::-1], 1, 1) if mirror else Z; FQ = np.fft.rfft(Q, axis=1); E = np.exp(1j * np.radians(np.outer(turn * tw[0], k))) * FQ * FU; G = np.empty((len(tw), len(k)), complex)
        for i in range(len(tw)): G[i] = E.sum(0); E *= st
        C = np.fft.irfft(G, na, axis=1); i, m = divmod(int(np.abs(C).argmax()), na); far = np.abs(C); sg = np.sign(C[i, m]); z = far[i, m] / C.std()
        far[max(0, i - 25):i + 26, np.abs((np.arange(na) - m + na // 2) % na - na // 2) < 50] = 0; slip = a[m] + turn * tw[i]; slip, good, seen = follow(FQ * FU * sg, Q, U, turn, slip, na)
        b = dict(seen=seen, first=float(sg * C[i, m]), far=float(far.max()), z=float(z), mirror=mirror, dark=bool(sg < 0), by='edges' if edge else 'tone', slip=slip, r=r, turn=turn, twist=float(tw[i]), bend=None, covered=0.)
        if good.sum() > 40: c = np.polyfit(turn[good], slip[good], 1); b.update(twist=float(c[0]), bend=float(np.ptp(slip[good] - np.polyval(c, turn[good]))), covered=float(np.ptp(turn[good])))
        out.append(b)
    return out


def follow(X, Q, U, turn, slip, na):
    grid = np.arange(-6, 6.01, .1); k = np.arange(X.shape[1]); knots = np.linspace(0, 1, 15); shift = np.exp(1j * np.radians(np.outer(k, grid))); good = np.zeros(15, bool); full = np.r_[1, np.full(len(k) - 2, 2), 1] / na
    for it in range(4):
        W = X * np.exp(1j * np.radians(np.outer(slip, k))) * full; mid, off, wt = [], [], []
        for c in knots:
            g = np.exp(-(turn - c) ** 2 / 2 / .05 ** 2); y = np.real((W * g[:, None]).sum(0) @ shift); e = np.sqrt((g[:, None] * Q ** 2).sum() * (g[:, None] * U ** 2).sum()) + 1e-9; j = int(y.argmax()); o = grid[j]; inside = 0 < j < len(grid) - 1
            if inside: q = y[j - 1] - 2 * y[j] + y[j + 1]; o += .05 * (y[j - 1] - y[j + 1]) / q if q else 0
            mid.append((turn * g).sum() / g.sum()); off.append(o); wt.append(max(0, y[j] / e) ** 2 if inside else 0)
        mid, off, wt = map(np.array, (mid, off, wt)); good = wt > max(.004, .05 * wt.max())
        if good.sum() < 6: break
        fit = np.where(good, off, np.interp(mid, mid[good], off[good])); slip = slip + np.interp(turn, mid, ndimage.gaussian_filter1d(ndimage.median_filter(fit, 3, mode='nearest') if it == 0 else fit, .7, mode='nearest'))
    seen = float(np.real((X * np.exp(1j * np.radians(np.outer(slip, k))) * full).sum())); return slip, (np.interp(turn, mid, good.astype(float)) > .5) if good.sum() >= 6 else np.zeros(len(turn), bool), seen


def straighten(lin, pose, plan, reg, fit, r, na=3600):
    """the photo as if every turn had landed where it should: rows at layout radius r (mm), columns anticlockwise from 12"""
    a = (np.arange(na) + .5) * 360 / na; zoom = (plan['rOut'] - plan['rIn']) / 86.36; slip = np.interp(-r, -reg['r'], reg['slip']); A = a[None] + slip[:, None]
    return sample(lin, pose, (fit[0] + fit[1] * (plan['rOut'] - (146 - r)) if zoom == 1 else fit[0] + fit[1] * (plan['rOut'] - (146 - r) * zoom))[:, None] + 0 * A, -A if reg['mirror'] else A)


def radii(lin, pose, plan, stereo, reg, fit):
    """the first and last groove may not be where we asked, and the disc finder can take the first groove for the rim: fit radius = a + b * radius"""
    D = design(plan, stereo); r = np.arange(150, 55, -.2); Q = np.log(np.nan_to_num(np.maximum(straighten(lin, pose, plan, reg, fit, r, 720), 0)) + .003); T = np.zeros((len(r), 720), np.float32)
    v = D['v'].reshape(864 // 2, 2, 720, 5)[..., 0].mean(1) if D['v'].shape == (864, 3600) else D['v'][::2, 2::5]; i0 = np.argmin(np.abs(r - 145.9)); T[i0:i0 + len(v)] = 1 / (1 + (v / 4) ** 1.5); f = lambda z: (lambda q: q - ndimage.uniform_filter1d(q, 75, axis=0))(ndimage.gaussian_filter(z, (1, 1)))
    if reg['by'] == 'edges': Q, T = edges(ndimage.gaussian_filter(Q, 1)), edges(T)
    Q, T = f(Q), f(T); mid, off, wt = [], [], []
    for c in (138, 128, 119, 103, 86, 77, 67):
        w = np.nonzero(np.abs(r - c) < 9)[0]; sh = np.arange(-22, 23); w = w[(w + sh[0] >= 0) & (w + sh[-1] < len(r))]; y = np.array([(Q[w + k] * T[w]).sum() / np.sqrt((Q[w + k] ** 2).sum() * (T[w] ** 2).sum() + 1e-12) for k in sh]) * (1 if reg['by'] == 'edges' or reg['dark'] else -1); j = int(y.argmax())
        if 0 < j < len(sh) - 1 and y[j] > .1: q = y[j - 1] - 2 * y[j] + y[j + 1]; mid.append(c); off.append(-(sh[j] + .5 * (y[j - 1] - y[j + 1]) / q) * .2); wt.append(y[j])
    if len(mid) < 4: return fit
    c = np.polyfit(mid, off, 1, w=wt); res = np.abs(np.polyval(c, mid) - off); keep = res < max(.3, 2 * np.median(res)); c = np.polyfit(np.array(mid)[keep], np.array(off)[keep], 1, w=np.array(wt)[keep]) if keep.sum() >= 3 else c
    return fit[0] + fit[1] * c[1], fit[1] * (1 + c[0])


def find_layout(lin, pose, plan, stereo):
    fit = (0., 1.); reg = register(lin, pose, plan, stereo, fit)
    for _ in range(2):
        if reg['margin'] < .02: break
        f2 = radii(lin, pose, plan, stereo, reg, fit); moved = max(abs(f2[0] + f2[1] * r - fit[0] - fit[1] * r) for r in (60, 146)); r2 = register(lin, pose, plan, stereo, f2)
        if r2['by'] == reg['by'] and r2['seen'] < reg['seen'] * .98: break
        reg, fit = r2, f2
        if moved < .15: break
    return reg, fit


# ---------------------------------------------------------------- measuring
def contrast(ratio): return (1 - ratio) / (1 + ratio)


def beside(Q, v):
    """brightness of the smooth groove, carried across from the nearest smooth places"""
    quiet = ndimage.binary_erosion(np.pad(v == 0, ((0, 0), (8, 8)), 'wrap'), np.ones((9, 9)))[:, 8:-8] & np.isfinite(Q); f = lambda z: ndimage.gaussian_filter(z.astype(np.float32), (25, 35), mode=('nearest', 'wrap'), truncate=5)
    return f(np.where(quiet, Q, 0)) / np.maximum(f(quiet), 1e-9)


def wave_height(p, x, period):
    """size of the wave of this period in the profile p(x), and of the noise at periods either side, both as half the step of an on-off pattern"""
    def h(T):
        A = np.stack([np.ones_like(x), x - x.mean(), np.cos(2 * np.pi * x / T), np.sin(2 * np.pi * x / T)], 1); return float(np.hypot(*np.linalg.lstsq(A, p, rcond=None)[0][2:]) * np.pi / 4)
    n = len(x) * (x[1] - x[0]) / period; side = [h(period / (1 + q / n)) for q in (-2.5, -1.5, 1.5, 2.5) if 1 + q / n > .3]; return h(period), float(np.median(side)) if side else 0.


def measure(Q, plan, stereo):
    D = design(plan, stereo); v, r, a = D['v'], D['r'], D['a']; X = Q / np.maximum(beside(Q, v), 1e-5); box = lambda i, dr=.8, da=2.5: X[np.ix_((r < i['r1'] - dr) & (r > i['r0'] + dr), (a > i['a0'] + da) & (a < i['a1'] - da))]
    mean = lambda b: float(np.nanmean(b)) if np.isfinite(b).mean() > .8 else float('nan'); out = {}
    # patches
    groups = {}
    for i in plan['items']:
        if i['kind'] != 'patch': continue
        name = 'constant' if i['name'] == 'vertical' and not stereo else i['name']; groups.setdefault((name, i['level']), {}).setdefault(i['where'], []).append(contrast(mean(box(i))))
    null = np.array(sum(groups.pop(('silent', 10)).values(), [])); out['silent'] = float(np.nanmax(np.abs(null))) if np.isfinite(null).any() else 0.
    out['patches'] = []
    for (name, lev), g in sorted(groups.items()):
        w = {k: np.array(q) for k, q in g.items()}; z = np.concatenate(list(w.values())); z = z[np.isfinite(z)]
        if len(z) < 3: continue
        out['patches'].append(dict(kind=name, level=lev, contrast=float(z.mean()), rim=float(np.nanmean(w['rim'])), inner=float(np.nanmean(w['inner'])), spread=float(z.std(ddof=1)), n=len(z)))
    # spokes: the same hiss in twelve directions
    s = plan['spoke']; out['spokes'] = []
    for k in range(12):
        half = (s['heavy'] if k == 0 else s['width']) / 2 - .5; d = np.abs((a - 30 * k + 180) % 360 - 180); rows = (r < 129) & (r > 62) & (D['code'][:, int(k * 300) % 3600] < 4); out['spokes'].append(contrast(mean(X[np.ix_(rows, d < half)])))
    # lines
    out['lines'] = []; seen = set()
    for i in plan['items']:
        if i['kind'] not in ('across', 'along') or (i['kind'], i.get('set'), i['w']) in seen: continue
        seen.add((i['kind'], i.get('set'), i['w'])); g = [j for j in plan['items'] if j['kind'] == i['kind'] and j.get('set') == i.get('set') and j['w'] == i['w']]; lo, hi = min(j['a0'] for j in g), max(j['a1'] for j in g); r1, r0 = max(j['r1'] for j in g), min(j['r0'] for j in g)
        if i['kind'] == 'across': b = X[np.ix_((r < r1 - .8) & (r > r0 + .8), (a > lo) & (a < hi))]; p = np.nanmean(b, 0); x = a[(a > lo) & (a < hi)] * np.pi / 180 * (r1 + r0) / 2
        else: b = X[np.ix_((r < r1) & (r > r0), (a > lo + .7) & (a < hi - .7))]; p = np.nanmean(b, 1); x = r[(r < r1) & (r > r0)]
        if not np.isfinite(p).all(): continue
        h, n = wave_height(p, x, 2 * i['w']); out['lines'].append(dict(way=i['kind'], set=i.get('set', 'a'), vertical=bool(stereo and i['vert']), mm=i['w'], height=h, noise=n))
    # grey steps
    out['grey'] = {q: [mean(box(i, .5, 2.5)) for i in sorted((j for j in plan['items'] if j['kind'] == 'grey' and j['set'] == q), key=lambda j: j['step'])] for q in 'ab'}
    # plain hiss: how blotchy is it on its own?
    i = next(j for j in plan['items'] if j['kind'] == 'plain'); b = box(i); out['plain'] = contrast(mean(b)); f = ndimage.gaussian_filter(np.nan_to_num(b, nan=1.), (5, 6)); f -= ndimage.gaussian_filter(f, (60, 60)); out['blotch'] = float(f.std() / max(abs(1 - np.nanmean(b)), 1e-3))
    return out, X


def cover_match(X, plan, covers):
    """is the piece of cover the right one? compares it with every cover in the folder, as score.py does with whole sides"""
    D = design(plan, False); R, a = D['r'], D['a']; m = np.zeros(X.shape, bool)
    for i in plan['items']:
        if i['kind'] == 'cover': m[np.ix_((R < i['r1']) & (R > i['r0']), (a > i['a0'] + .3) & (a < i['a1'] - .3))] = True
    rows, cols = np.nonzero(m.any(1))[0][::5], np.nonzero(m.any(0))[0][::5]; w = m[np.ix_(rows, cols)].astype(np.float32); sm = lambda z, s: ndimage.gaussian_filter(np.where(w > 0, z, 0) * w, s) / np.maximum(ndimage.gaussian_filter(w, s), .05)
    hp = lambda z: ((sm(z, 1) - sm(z, 14)) * w)[w > 0]; p = hp(np.log(np.nan_to_num(ndimage.uniform_filter(np.nan_to_num(X, nan=1.), 5)[np.ix_(rows, cols)], nan=1.) + .05)); res = []
    rr, aa = np.meshgrid(R[rows], a[cols], indexing='ij'); own = plan.get('cover_path') or os.path.join(HERE, '../../images', plan['cover']); t0 = hp(cover_tone(own, rr, aa)); cc = lambda x, y: float(np.corrcoef(x, y)[0, 1])
    for f in sorted(glob.glob(os.path.join(covers, '*.jpg'))):
        t = hp(cover_tone(f, rr, aa))
        if cc(t, t0) < .8: res.append((-cc(p, t), os.path.basename(f)[:-4]))
    mine = -cc(p, t0); res.sort(reverse=True); return dict(right=mine, best_wrong=res[0][0] if res else 0., n=len(res) + 1, found=bool(res and abs(mine) > .15 and mine > 1.3 * max(abs(x[0]) for x in res)))


def smallest(lines, way, vertical, photo_mtf):
    """finest line width still seen, going down from the coarsest without a gap: (mm or None, True if only the photo stops it)"""
    g = {}
    for l in lines:
        if l['way'] == way and (vertical is None or l['vertical'] == vertical): g.setdefault(l['mm'], []).append(l)
    if not g: return None, False
    w = sorted(g, reverse=True); h = {k: np.mean([l['height'] for l in g[k]]) for k in w}; n = {k: np.mean([l['noise'] for l in g[k]]) for k in w}; best = None; top = max(h[k] for k in w[:3])
    for k in w:
        if h[k] < max(.03, 2.5 * n[k], .35 * top): return best, bool(photo_mtf(k) < .55)
        best = k
    return best, False


def tone_curve(grey, plan, top):
    """engine.js makes hiss in proportion to the tone; a disc doesn't darken in proportion. [[tone wanted, tone to ask the engine for], ...]"""
    k = plan['top'] / 10; v = np.array([0] + plan['grey']) * k; L = np.array([1] + list(grey)); ok = np.isfinite(L) & (v <= top * 1.01)
    if ok.sum() < 4: return None, 0
    v, L = v[ok], np.minimum.accumulate(np.clip(L[ok], 1e-3, None)) ** (1 / 2.2); distinct = 1 + int((L[0] - L[-1]) / .04)      # lightness as the eye sees it, roughly; 0.04 is an easy step to see
    if L[0] - L[-1] < .05: return None, distinct
    fine = np.linspace(0, v[-1], 400); l = np.interp(fine, v, L); f = 10 ** (plan['floorDb'] / 20); t = np.linspace(0, 1, 11)
    want = L[0] - t * (L[0] - L[-1]); ask = np.interp(-want, -l + np.arange(400) * 1e-9, fine) / v[-1]; return [[round(float(x), 2), round(float(np.clip((y - f) / (1 - f), 0, 1)), 3)] for x, y in zip(t, ask)], distinct


# ---------------------------------------------------------------- the verdict
def read(img, plan, stereo=False, covers=os.path.join(HERE, 'page/covers')):
    """-> dict(verdict, why, notes, next (engine settings), measured)"""
    no = lambda *why, **k: dict(verdict="can't tell", why=list(why), next=None, **k); long = max(img.shape[:2])
    if long > 3600: img = cv2.resize(img, None, fx=3600 / long, fy=3600 / long, interpolation=cv2.INTER_AREA)
    if min(img.shape[:2]) < 900: return no('The photo is too small. Send the original file, not a preview.')
    pose, found = S.find_disc(img, S.GEOM)
    if pose is None or found < .35: return no('No whole disc found in the photo. Get all of the rim in, on a plain background.')
    lin = linear(img); q = quality(img, lin, pose, plan); bad = []
    if q['inside'] < .97: bad.append('Part of the disc is outside the photo.')
    if q['px_per_mm'] < 3.2: bad.append('The disc is too small in the photo. Fill the frame with it.')
    reg, fit = find_layout(lin, pose, plan, stereo); known = reg['seen'] > .06 and reg['margin'] > .03 and reg['covered'] > .5
    if known: q = dict(quality(img, lin, pose.scaled(1) if fit == (0., 1.) else S.Pose(pose.cx, pose.cy, pose.M, pose.b, pose.scale * (fit[0] / 146 + fit[1])), plan))
    else:           # which circle is the rim? the one that leaves the plainest dark ring outside the grooves
        q = max((quality(img, lin, S.Pose(pose.cx, pose.cy, pose.M, pose.b, k), plan) for k in (.97, 1., 1.031)), key=lambda z: z['lit'])
    blur_mm = (q['blur_px'] or 3.) / q['px_per_mm']; m = dict(photo=q, layout={k: reg[k] for k in ('seen', 'margin', 'mirror', 'twist', 'bend', 'covered', 'by')})
    if q['clipped'] > .05: bad.append('Parts of the grooves are burnt out to white. Tap the disc to focus, then slide the brightness down.')
    if q['level'] < .01: bad.append('The grooves are almost black. Move the torch right beside the lens, or slide the brightness up.')
    if blur_mm > 1.3: bad.append('The photo is blurred. Rest the phone on something and use the timer.')
    if bad: return no(*bad, measured=m)
    badly_lit = q['lit'] < 3 or q['even'] < .12; relight = ('The light is not coming from beside the lens: the grooves should shine back evenly all the way round, and they do not.', 'Hold the torch right beside the lens, straight above the spindle.')
    if not known:
        if badly_lit: return no(*relight, measured=m)
        if reg['seen'] > .035 and reg['margin'] > .01: return no('Something of the layout may be there, but too faintly to be sure. Take a sharper photo in a darker room.', measured=m)
        return dict(verdict='stop', why=['The photo is good and evenly lit, but none of the test shapes can be found on the disc. This lathe\'s hiss does not show.', 'Before giving up: take a second photo, and check with the cutter that the level tone was set as asked.'], next=None, measured=m)
    d, X = measure(straighten(lin, pose, plan, reg, fit, design(plan, stereo)['r']), plan, stereo); m.update(d); notes = []; k = plan['top'] / 10
    if reg['mirror']: notes.append('MIRROR IMAGE. If the label also reads backwards, the phone flipped the photo. If the label reads normally, the picture is cut the wrong way round: tell us.')
    P = d['patches']; sign = 1 if np.sum([p['contrast'] for p in P]) >= 0 else -1; m['hiss_is'] = 'dark' if sign > 0 else 'bright'
    if sign < 0: notes.append('Hiss came out BRIGHT here, the opposite of what we expect with the torch beside the lens.')
    if not P: return no('Too few patches can be measured.', measured=m)
    for p in P: p['worst'] = sign * min(sign * p['rim'], sign * p['inner']); p['sure'] = bool(abs(p['contrast']) > max(2.5 * p['spread'] / np.sqrt(p['n']), 1.5 * d['silent']))
    good = [p for p in P if sign * p['contrast'] >= SHOWS and p['sure']]
    if badly_lit and not any(sign * p['worst'] >= BOLD for p in good): return no(*relight, measured=m, notes=notes)        # never 'stop' on a badly lit photo
    mixed = lambda: no('Hiss is dark in some directions and bright in others, so the torch was too far from the lens or not above the spindle. The hiss does show. Take it again with the torch touching the lens.', measured=m, notes=notes)
    sp = np.array(d['spokes']); sp = sp[np.isfinite(sp)]; flips = bool(sp.size and sp.min() < -.06 and sp.max() > .06)
    if flips and not any(p['kind'] == 'vertical' for p in good): return mixed()
    if not good: return dict(verdict='stop', why=[f"The layout can just be found, but no patch reaches a contrast of {SHOWS}. This lathe's hiss is too faint to make a picture."], next=None, measured=m, notes=notes)
    top = max(sign * p['worst'] for p in good); rank = lambda p: (p['level'], p['kind'] != 'constant' and p['kind'] != 'vertical', p['kind'] == 'high')
    best = min((p for p in good if sign * p['worst'] >= .92 * top), key=rank)          # nearly as good but quieter, wins
    if flips and best['kind'] != 'vertical': return mixed()
    vert = best['kind'] == 'vertical'; c = sign * best['worst']; two = stereo and any(l['vertical'] for l in d['lines']); mtf = lambda w: np.exp(-2 * (np.pi * blur_mm / 2.5 / (2 * w)) ** 2)
    if stereo:
        lat = {p['level']: p for p in P if p['kind'] == 'constant'}; ver = {p['level']: p for p in P if p['kind'] == 'vertical'}
        if 10 in ver and abs(ver[10]['contrast']) < SHOWS and lat.get(10) and abs(lat[10]['contrast']) > .15: notes.append('The up-and-down patches are blank: the head seems to be mono.'); two = False
    across, lim1 = smallest(d['lines'], 'across', vert if two else (False if stereo else None), mtf); along, lim2 = smallest(d['lines'], 'along', None, mtf)
    pair = d['grey']; g = pair['b'] if vert else pair['a'] if stereo else np.nanmean([pair['a'], pair['b']], 0); g = np.array(g, float); g = g if sign > 0 else 1 / g; curve, tones = tone_curve(g, plan, best['level'] * k)
    match = cover_match(X * 1. if sign > 0 else 1 / np.maximum(X, .05), plan, covers); m.update(smallest_across=across, smallest_along=along, photo_limits_detail=bool(lim1 or lim2), tones=tones, cover=match)
    err = reg['twist'] / (360e-6 * plan['turns']); ppm = ((1 + plan['ppm'] * 1e-6) * (1 + err * 1e-6) - 1) * 1e6; m.update(ppm_error=err, twist_deg=reg['twist'], bend_deg=reg['bend'])
    if vert: notes.append('The lines along the groove are cut sideways only, so for this up-and-down setting the smallest line is taken from the ones across it.')
    detail = across or 99 if vert else max(across or 99, along or 99); bend = reg['bend'] if reg['bend'] is not None else 99
    nxt = dict(velocity=best['level'] * k, lo=3000 if best['kind'] == 'high' else 1000, hi=8000 if best['kind'] == 'high' else 3000, envelope='noise' if best['kind'] == 'noise' else 'constant', mode='vertical' if vert else 'lateral', invert=sign > 0,
               ppm=None if plan.get('curve') else round(ppm, 1), lpi=plan['lpi'], smallestDetailMm=detail if detail < 99 else None, toneCurve=curve)
    why = [f"Best setting: {nxt['velocity']:g} cm/s peak, {nxt['lo'] / 1000:g}-{nxt['hi'] / 1000:g} kHz, {nxt['envelope']}, {nxt['mode']}. Contrast {c:.2f} at its weaker end (smooth groove {(1 + c) / max(1 - c, .01):.1f} times as bright as hiss)." if sign > 0 else f"Best setting: {nxt['velocity']:g} cm/s peak. Contrast {c:.2f}, hiss bright."]
    if plan.get('curve'): notes.append('This file used a speed curve, so the twist is left over from that curve. Work the next curve out with speed.py.')
    if d['blotch'] > .5: notes.append('Plain hiss is blotchy on its own. Fine tones will be lost in it.')
    out = lambda verdict: dict(verdict=verdict, why=why, notes=notes, next=dict(nxt, style='fine' if verdict == 'fine' else 'bold') if verdict in ('fine', 'bold') else None, measured=m)
    if c < FINE and not vert and sp.size and sp.max() > .3 and sp.min() < .45 * sp.max(): return no(*why, 'The hiss does show, but much more strongly in some directions than others, so the torch was a little too far from the lens. Take it again, torch touching the lens.', measured=m, notes=notes)
    if BEND_BOLD < bend < 9: notes.append('A close call on the wander.')
    if bend > BEND_BOLD: notes.append('With this much wander the twist and ppm figures are not to be trusted.'); why.append(f'The platter wandered {bend:.1f} degrees during the cut, which no single speed setting can fix. The hiss does show. Look at speed.py live, or another lathe, before stopping for good.'); return out('stop')
    if BOLD * .75 < c < BOLD: notes.append('A close call: a second, sharper photo could tip it to bold.')
    if c < BOLD: why.append(f'That is under {BOLD}, too faint for even plain shapes.'); return out('stop')
    if detail > BOLD_MM:
        if lim1 or lim2: return no(*why, 'The photo is not sharp enough to judge the lines.', measured=m, notes=notes)
        why.append(f'Lines of {BOLD_MM:g} mm are lost, so shapes would blur.'); return out('stop')
    short = []
    if c < FINE: short.append(f'contrast is under {FINE}')
    if bend > BEND_FINE: short.append(f'the platter wandered {bend:.1f} degrees')
    if d['blotch'] > .5: short.append('the hiss is blotchy')
    if tones < 4: short.append(f'only {tones} grey levels can be told apart')
    if short: why.append('Not fine: ' + ', '.join(short) + '.'); return out('bold')
    if detail > FINE_MM:
        if lim1 or lim2: return no(*why, 'Bold shapes will work. Whether fine ones will, this photo is not sharp enough to say.', measured=m, notes=notes)
        why.append(f'Not fine: lines under {detail:g} mm are lost.'); return out('bold')
    if not match['found']: why.append('Not fine: the piece of cover could not be told apart from the other covers.'); return out('bold')
    why.append(f"Lines down to {detail:g} mm survive, {tones} grey levels, wander {bend:.1f} degrees, and the piece of cover was picked out of {match['n']}."); return out('fine')


def draw(plan, stereo, path):
    """the layout, as it should look with the torch beside the lens"""
    from PIL import Image, ImageDraw, ImageFont
    n, D = 1700, design(plan, stereo); y, x = np.mgrid[:n, :n] - n / 2 + .5; sc = 185 / (n / 2); R, A = np.hypot(x, y) * sc, np.degrees(np.arctan2(-x, -y)) % 360; i = ((146 - R) * 10).astype(int); ok = (i >= 0) & (i < D['v'].shape[0]); V, C = D['v'][np.clip(i, 0, D['v'].shape[0] - 1), (A * 10).astype(int) % 3600], D['code'][np.clip(i, 0, D['v'].shape[0] - 1), (A * 10).astype(int) % 3600]
    t = (V / 10)[..., None] ** .6; ink = np.array([[40, 40, 40], [35, 95, 170], [190, 95, 20], [40, 40, 40], [120, 40, 130]])[np.where(C >= 4, 4, C)]; im = np.where(ok[..., None], 245 * (1 - t) + ink * t, np.where(((R < 150) & (R > 50))[..., None], 70, 255)).astype(np.uint8)
    im = Image.fromarray(np.concatenate([im, np.full((n, 900, 3), 255, np.uint8)], 1)); d = ImageDraw.Draw(im)
    try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 26); b = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 30)
    except OSError: f = b = ImageFont.load_default()
    lab = {0: 'grey 1', 1: 'lines across 1', 2: 'lines along', 3: 'plain hiss', 4: 'letter F', 5: 'lines across 2', 6: 'grey 2', 9: '        cover'}
    for c, s in lab.items(): th = np.radians(c * 30 + 15); p = (n / 2 - np.sin(th) * 167 / sc, n / 2 - np.cos(th) * 167 / sc); d.text(p, s, fill=0, font=f, anchor='mm')
    d.text((n / 2, n / 2 - 175 / sc), '12 o\'clock: heavy spoke', fill=0, font=f, anchor='mm'); L = [(b, f"Test side, {'stereo' if stereo else 'mono'} file"), (f, 'Seen from above. SIMULATED layout, not a photo.'), (f, '')]
    L += [(b, 'Rings, from the rim inwards (time)')] + [(f, z) for z in ('0:00   level tone, 1 kHz, 5 cm/s', '0:25   outer patches, 2 cm/s', '1:55   outer patches, 5 cm/s', '3:25   outer patches, 10 cm/s', '5:05   lines, greys, F, cover, up to 10 cm/s', '13:12  inner patches, 2 cm/s', '14:42  inner patches, 5 cm/s', '16:12  inner patches, 10 cm/s', '17:47  silence')] + [(f, '')]
    L += [(b, 'Patches, anticlockwise from 12, repeating'), (f, '1  constant, 1-3 kHz (black)'), (f, '2  noise, 1-3 kHz (blue)'), (f, '3  constant, 3-8 kHz (orange)'), (f, '    silent at 10 cm/s'), (f, '4  ' + ('vertical, 1-3 kHz (purple)' if stereo else 'constant again')), (f, ''), (b, 'Lines'), (f, '6, 3, 2, 1 and 0.5 mm wide'), (b, 'Greys'), (f, ', '.join(f'{g:g}' for g in plan['grey'][:4]) + ','), (f, ', '.join(f'{g:g}' for g in plan['grey'][4:]) + ' cm/s')]
    for i, (g, s) in enumerate(L): d.text((n + 60, 120 + i * 44), s, fill=(20, 20, 20), font=g)
    im.save(path)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument('photo', nargs='?'); p.add_argument('--file', choices=('mono', 'stereo'), default='mono', help='which file was cut'); p.add_argument('--plan'); p.add_argument('--json', help='save everything measured')
    p.add_argument('--diagram'); a = p.parse_args(); plan = load_plan(a.plan); st = a.file == 'stereo'
    if a.diagram: draw(plan, st, a.diagram)
    if not a.photo:
        if not a.diagram: p.error('give a photo')
        return
    img = cv2.imread(a.photo, cv2.IMREAD_COLOR)
    if img is None: raise SystemExit('Cannot open that photo. Save it as a JPEG or PNG (phones: "most compatible").')
    r = read(img, plan, st); print(f"VERDICT: {r['verdict'].upper()}"); [print('  ' + w) for w in r['why'] + r.get('notes', [])]; m = r.get('measured', {})
    if 'patches' in m:
        print('\nContrast of each patch (smooth against hiss)      average    rim   inner')
        for q in m['patches']: print(f"  {q['kind']:9s} {q['level'] * plan['top'] / 10:4g} cm/s {'' if q.get('sure', True) else '(not certain)':>16s}            {q['contrast']:6.2f} {q['rim']:6.2f} {q['inner']:6.2f}")
        lim = ' (or finer: the photo stops there)' if m.get('photo_limits_detail') else ''; show = lambda w: 'none' if w is None else f'{w:g} mm'
        if 'smallest_across' in m: print(f"\nSmallest line   across the groove {show(m['smallest_across'])}, along it {show(m['smallest_along'])}{lim}\nGrey levels     about {m['tones']} can be told apart\nTwist           {m['twist_deg']:+.1f} degrees from rim to centre (anticlockwise is +), {m['ppm_error']:+.1f} ppm\nWander          {m['bend_deg']:.1f} degrees beyond that\nHiss is         {m['hiss_is']}\nMirrored        {'YES' if m['layout']['mirror'] else 'no'}\nPiece of cover  {'found' if m['cover']['found'] else 'not found'} (match {m['cover']['right']:.2f}, best wrong cover {m['cover']['best_wrong']:.2f})")
    if r['next']: print('\nSettings to use next:\n' + json.dumps(r['next']))
    if a.json: json.dump(r, open(a.json, 'w'), indent=1, default=float)


if __name__ == '__main__': main()
