# SECOND and ODDS in ear/starts.js, from simulated gigs.  doubt-fit.py DIR (written by doubt-cues.mjs)
# Gigs named test* are only scored. The artist's recordings keep a click's time and real bands do not, so the beat is first
# made to wander and blur until it repeats no better than it does in real gigs.
import json, glob, sys, zlib, numpy as np
from scipy.optimize import minimize
LOOKS = 11025 / 1103; SHIPPED = dict(body=3.5, step=.95, dip=3.89, hit=2.18, turn=2.85, tilt=1.1, told=.38, first=1.5); HAND = {k: v for k, v in SHIPPED.items() if k != 'body'}; NEW = ['run', 'edge', 'pace']
ODD = {'drums', 'hat', 'drone'}; LG = np.arange(3, 41); HW = 60; B = np.exp(-.5 * ((LG[:, None] - LG) / (.05 * LG[:, None] + .3)) ** 2); B /= B.sum(1, keepdims=True)
def drift(r):
    key = (r['id'] + r['slug']).encode(); Q = np.random.default_rng(zlib.crc32(key) + 1); sd, noise = Q.uniform(.01, .06), Q.uniform(0, 2.2); R = np.random.default_rng(zlib.crc32(key)); b = r['beat']; T = len(b); k = T // 25 + 3; v = np.zeros(k); x = 0
    for i in range(k): x = .85 * x + R.normal(0, sd * np.sqrt(1 - .85 ** 2)); v[i] = x
    d = np.cumsum(np.interp(np.arange(T), np.arange(k) * 25, v)); d -= np.linspace(d[0], d[-1], T); p = np.clip(np.arange(T) + d, 0, T - 1.01); i = p.astype(int); f = (p - i)[:, None]; return b[i] * (1 - f) + b[i + 1] * f + R.gamma(1, 1, (T, 3)) * b.mean(0) * noise * R.uniform(.5, 1.5)
def pace(b, n, e):       # as in starts.js
    b = np.minimum(b, .6); P = np.pad(b, ((HW, HW), (0, 0))); at = np.minimum(len(b) - 1, np.round(np.arange(n) / 2 * LOOKS).astype(int)); A = []
    for k in range(3): w = np.lib.stride_tricks.sliding_window_view(P[:, k], 2 * HW)[at]; w = w - w.mean(1, keepdims=True); a = np.fft.irfft(np.abs(np.fft.rfft(w, 4 * HW, axis=1)) ** 2, axis=1); A.append(a[:, LG] / (a[:, :1] + 1e-6) * (2 * HW / (2 * HW - LG)))
    A = np.stack(A, 1) @ B.T; A -= A.mean(2, keepdims=True); t = A[min(n - 1, e + 4):].mean(0); return (A.reshape(n, -1) @ t.ravel()) / np.sqrt((A ** 2).sum((1, 2)) * (t ** 2).sum() + 1e-6)
at = lambda v, i: v[np.clip(i, 0, len(v) - 1)] * ((i >= 0) & (i < len(v)))
def win(v, i, a, b): n = len(v); c = np.r_[0, np.cumsum(v)]; x = np.clip(i + a, 0, n); y = np.clip(i + b, 0, n); return (c[y] - c[x]) / np.maximum(1, y - x)
def load(d):
    o = []
    for f in sorted(glob.glob(d + '/*.json')):
        for r in json.load(open(f)):
            if 'false start' in r['tags']: continue
            c = np.array(r['cues']); r['t'] = c[:, 0]; r['c'] = {k: c[:, i] for i, k in enumerate(r['keys'])}; n = r.get('n') or len(r['level']); r['i'] = np.round(r['t'] * 2).astype(int) - r['a']; r['e'] = int(round(r['under'] * 2)) - r['a']; r['beat'] = np.array(r['beat']).reshape(-1, 3)
            d_ = np.abs(r['t'] - r['m']); r['y'] = np.exp(-d_) * (d_ < 5); r['w'] = .2 if set(r['tags']) & ODD else 1      # rare in life, common here
            p = r['pace'] = pace(drift(r), n, r['e']); k = np.arange(n) + r['a'] - r['like']['a']; v = np.array(r['like']['v']); g = (k >= 0) & (k < len(v)); l = np.zeros(n); l[g] = v[k[g]]; l = np.clip(l - .45, -1, 1); r['Z'] = np.c_[l, p, np.maximum(0, l), np.maximum(0, p - .45), l * np.maximum(0, p)]; o.append(r)
    return o
def odds(S, l2=10):
    X, y, s = [], [], []
    for r in S: d = (np.arange(len(r['Z'])) + r['a']) / 2 - r['m']; g = (np.arange(len(d)) < r['e']) & (np.abs(d) < 25) & (np.abs(d) > 1); X.append(r['Z'][g]); y.append(d[g] > 0); s.append(np.full(g.sum(), 20 * r['w'] / max(1, g.sum())))
    X, y, s = np.concatenate(X), np.concatenate(y) * 1., np.concatenate(s); p = (s * y).sum() / s.sum(); s = np.where(y > 0, s * .5 / p, s * .5 / (1 - p)); mu, sd = X.mean(0), X.std(0) + .05; Z = np.c_[(X - mu) / sd, np.ones(len(X))]
    def f(w): q = Z @ w; g = l2 * w; g[-1] = 0; return (s * (np.logaddexp(0, q) - y * q)).sum() + .5 * g @ w, Z.T @ (s * (1 / (1 + np.exp(-q)) - y)) + g
    w = minimize(f, np.zeros(6), jac=True, method='L-BFGS-B').x; return np.r_[w[:-1] / sd, w[-1] - (w[:-1] / sd) @ mu]
def derive(r, w):
    v = r['Z'] @ w[:-1] + w[-1]; i, e = r['i'], r['e']; p = 1 / (1 + np.exp(-np.clip(v, -6, 6))); c = np.r_[0, np.cumsum(np.clip(v, -3, 3))]; r['c'].update(run=(c[max(e, 0)] - c[np.minimum(i, e)]) / 10, edge=(1 - win(p, i, -8, -1)) * win(p, i, 1, 9), pace=at(r['pace'], i + 8) - at(r['pace'], i - 8))
def fit(S, ks=NEW, hand=HAND, l2=3):
    S = [r for r in S if r['y'].sum() > 0]
    def f(w):
        v, g = l2 * w @ w, 2 * l2 * w
        for r in S: X = np.c_[tuple(r['c'][k] for k in ks)]; s = X @ w + sum(a * r['c'][k] for k, a in hand.items()); p = np.exp(s - s.max()); p /= p.sum(); q = p * r['y'] + 1e-12; v -= r['w'] * np.log(q.sum()); g = g + r['w'] * ((p - q / q.sum()) @ X)
        return v, g
    return {**dict(zip(ks, minimize(f, np.zeros(len(ks)), jac=True, method='L-BFGS-B').x)), **hand}
def chance(r, w): s = sum(v * r['c'][k] for k, v in w.items()); p = np.exp(s - s.max()); return p / p.sum()
if __name__ == '__main__':
    A = load(sys.argv[1]); T = [r for r in A if r['id'].startswith('test')]; F = [r for r in A if not r['id'].startswith('test')]; ids = sorted({r['id'] for r in F}); fold = {k: i % 5 for i, k in enumerate(np.random.default_rng(0).permutation(ids))}
    for k in range(5):
        w = odds([r for r in F if fold[r['id']] != k]); [derive(r, w) for r in F if fold[r['id']] == k]
    o = odds(F); [derive(r, o) for r in T]; w = fit(F); print('ODDS', o.round(3).tolist()); print('SECOND', {k: round(float(v), 2) for k, v in w.items()})
    a, b, bad = [], [], []
    for r in T: p, q = chance(r, SHIPPED), chance(r, w); t = r['t'][np.argmax(p)]; near = np.abs(r['t'] - t) <= 3; a.append(p[near].sum()); b.append(q[near].sum()); bad.append(abs(t - r['m']) > 5)
    bad = np.array(bad)
    for rate in (.2, .28, .4): print(f'test gigs, {rate:.0%} flagged: misses caught before', (bad & (np.argsort(np.argsort(a)) < rate * len(a))).sum(), 'after', (bad & (np.argsort(np.argsort(b)) < rate * len(b))).sum(), 'of', bad.sum())
