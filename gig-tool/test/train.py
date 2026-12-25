import sys, json, os, numpy as np
W = os.environ['GIG_WORK']; K = 14
def load(id):
    X = np.fromfile(f'{W}/dump/{id}.f32', np.float32).reshape(-1, K).astype(float); J = json.load(open(f'{W}/sim/{id}.json')); n = len(X); y = np.zeros(n); w = np.ones(n)
    t = (np.arange(n) + .5) / 2
    for s in J['songs']:
        y[(t >= s['start']) & (t < s['end'])] = 1
        for b in (s['start'], s['end']): w[np.abs(t - b) < 1] = 0
        if any('feedback' in q for q in s.get('tags', [])): w[(t >= s['end']) & (t < s['end'] + 18)] = 0
        if any('breakdown' in q for q in s.get('tags', [])): w[(t > s['start'] + .3 * (s['end'] - s['start'])) & (t < s['start'] + .8 * (s['end'] - s['start'])) & (X[:, 0] < np.median(X[:, 0]) - 8)] = 0
    for k, a, b in J.get('events', []):
        if k in ('false', 'pa'): w[(t >= a) & (t < b)] = 0
    return X, y, w
def box(X, r):
    c = np.vstack([np.zeros(X.shape[1]), np.cumsum(X, 0)]); n = len(X); i = np.arange(n); a = np.maximum(0, i - r); b = np.minimum(n, i + r + 1); return (c[b] - c[a]) / (b - a)[:, None]
def feats(X):
    ref = np.median(X[X[:, 0] > np.median(X[:, 0])], 0); Z = X - ref; Z[:, 0] = np.maximum(Z[:, 0], -40)
    a = box(Z, 2); b = box(Z, 8); s = np.sqrt(np.maximum(0, box(Z ** 2, 8) - b ** 2)); return np.hstack([a, b, s, np.minimum(0, a[:, :1] + 6)])
def near(X):
    ref = np.median(X[X[:, 0] > np.median(X[:, 0])], 0); Z = X - ref; Z[:, 0] = np.maximum(Z[:, 0], -40); return box(Z, 1)
if __name__ == '__main__':
    ids = sys.argv[1].split(','); test = sys.argv[2].split(',') if len(sys.argv) > 2 else []
    D = {i: load(i) for i in ids + test}; F = {i: feats(D[i][0]) for i in D}
    def fit(tr, F=F, l2=3e-2):
        X = np.vstack([F[i] for i in tr]); y = np.hstack([D[i][1] for i in tr]); w = np.hstack([D[i][2] for i in tr]); w = w * np.where(y, .5 / np.sum(w * y), .5 / np.sum(w * (1 - y)))
        mu, sd = X.mean(0), X.std(0) + 1e-6; Z = np.hstack([(X - mu) / sd, np.ones((len(X), 1))]); b = np.zeros(Z.shape[1])
        for _ in range(12):
            p = 1 / (1 + np.exp(-np.clip(Z @ b, -30, 30))); g = Z.T @ (w * (p - y)) + l2 * np.r_[b[:-1], 0]; H = (Z * (w * p * (1 - p))[:, None]).T @ Z + l2 * np.eye(len(b)); b -= np.linalg.solve(H, g)
        c = b[:-1] / sd; return c, b[-1] - c @ mu, b
    def acc(m, i, F=F): p = F[i] @ m[0] + m[1]; y, w = D[i][1], D[i][2]; return ((p > 0)[(y == 1) & (w > 0)].mean(), (p <= 0)[(y == 0) & (w > 0)].mean())
    for i in ids: r = acc(fit([j for j in ids if j != i]), i); print(i, 'music %.3f other %.3f' % r)
    m = fit(ids)
    for i in test: print('test', i, 'music %.3f other %.3f' % acc(m, i))
    nm = 'lvl sub bass low mid hi air flat peak hold flux unst mxfl pulse'.split(); print({f'{p}{n}': round(v, 2) for (p, n), v in zip([(p, n) for p in ('a', 'b', 's') for n in nm] + [('', 'floor')], m[2])})

    N = {i: near(D[i][0]) for i in D}; m2 = fit(ids, N)
    for i in ids: r = acc(m2, i, N); print('near', i, '%.3f %.3f' % r)
    J = lambda m: dict(c=[round(float(v), 4) for v in m[0]], k=round(float(m[1]), 3)); import re
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../ear/sound.js'); s = open(p).read(); s = re.sub(r'/\*MODEL\*/.*?/\*END\*/', lambda _: '/*MODEL*/' + json.dumps(dict(wide=J(m), near=J(m2)), separators=(',', ':')) + '/*END*/', s, flags=re.S); open(p, 'w').write(s)
