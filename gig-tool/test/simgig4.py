# Fake gigs with real crowds (CROWD.md) between and over the songs, and openings on drums, hi-hat, a drone or one instrument.
# GIG_WORK=... CROWD=dir OUT=dir python3 simgig4.py fit|test first last      CROWD holds chosen.json and wav/<id>.wav
# A third of the crowd files (by who recorded them) and a third of the songs are only ever used in the test gigs.
import sys, json, os, subprocess, zlib, numpy as np
from scipy.signal import fftconvolve, butter, sosfilt, stft, istft
from scipy.ndimage import median_filter
W = os.environ['GIG_WORK']; CD = os.environ['CROWD']; OUT = os.environ['OUT']; SR = 22050; split = sys.argv[1]
os.makedirs(OUT + '/sim', exist_ok=True); X = json.load(open(CD + '/chosen.json'))
M = [m for m in json.load(open(W + '/manifest.json')) if os.path.exists(W + '/' + m['file'])]
SONGS = sorted({m['song'] for m in M}); TEST = [s for i, s in enumerate(sorted(SONGS, key=lambda s: zlib.crc32(s.encode()))) if i % 3 == 0]
def dec(f, af='anull'): return np.frombuffer(subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', f, '-af', af, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout, np.float32).copy()
rms = lambda x: float(np.sqrt(np.mean(x ** 2) + 1e-12))
norm = lambda x, r: x * (r / rms(x))
def bp(x, lo, hi): return sosfilt(butter(2, [lo, min(hi, SR / 2 - 50)], 'band', fs=SR, output='sos'), x).astype(np.float32)
def fade(x, a, b):
    x = x.copy(); a, b = [max(1, min(len(x) // 2, int(s * SR))) for s in (a, b)]; x[:a] *= np.linspace(0, 1, a, dtype=np.float32); x[-b:] *= np.linspace(1, 0, b, dtype=np.float32); return x
CLIP = {}
def clip(R, kind):
    ids = [k for k in X if X[k]['kind'] == kind and X[k]['split'] == split and os.path.exists(f'{CD}/wav/{k}.wav')]; k = ids[R.integers(len(ids))]
    if k not in CLIP:
        x = dec(f'{CD}/wav/{k}.wav'); on = np.nonzero(np.abs(x) > .02 * np.abs(x).max())[0]; CLIP[k] = norm(x[on[0]:on[-1] + 1], .1) if len(on) > 100 else np.zeros(2000, np.float32)
    return CLIP[k].copy()
def put(o, y, p): p = int(p); y = y[:max(0, len(o) - p)]; o[p:p + len(y)] += y
def bed(n, R, kinds, cross=1.5):      # real clips laid end to end, each fading into the next
    o = np.zeros(n, np.float32); p = 0
    while p < n:
        y = clip(R, kinds[R.integers(len(kinds))]); c = min(cross, len(y) / SR / 3); a = R.integers(0, max(1, len(y) // 3)); y = fade(y[a:], .02 if p == 0 else c, c); put(o, y, p); p += max(SR // 2, len(y) - int(c * SR))
    return o
def crowd(sec, R, attack=True):          # applause going up at once and dying away, several clips deep, with shouts and whistles
    n = int(sec * SR); o = sum(bed(n, R, ['crowd']) * R.uniform(.4, 1) for _ in range(int(R.integers(1, 4)))); t = np.arange(n) / SR
    for _ in range(int(R.poisson(sec / 5))): y = clip(R, ['shout', 'shout', 'whistle'][R.integers(3)]); put(o, fade(y[:3 * SR], .02, .1) * R.uniform(.3, 1.2), R.uniform(0, n))
    hold = R.uniform(.2, .8) * sec; env = np.minimum(1, t / R.uniform(.05, .8)) * np.exp(-np.maximum(0, t - hold) / R.uniform(.1, .4) / sec) if attack else 1; return norm(o, .1) * np.asarray(env, np.float32)
def hits(n, R, kind, gap):       # drum checks, tuning: no steady time
    o = np.zeros(n, np.float32); p = R.uniform(0, 1) * SR; same = clip(R, kind)
    while p < n:
        for _ in range(int(R.integers(1, 6))): put(o, fade(same, .001, .02) * R.uniform(.3, 1), p); p += SR * R.uniform(.25, 1) * gap
        if R.random() < .5: same = clip(R, kind)
        p += SR * R.exponential(1.2) * gap
    return o
def noodle(n, R, src):
    o = np.zeros(n, np.float32); p = 0
    while p < n: L = int(R.uniform(.5, 4) * SR); a = R.integers(0, len(src) - L); y = fade(norm(bp(src[a:a + L], 150, 4000), .1), .02, .05); put(o, y * R.uniform(.3, 1), p); p += L + SR * R.exponential(2)
    return o
def between(sec, R, src, loud, first=False):
    n = max(1, int(sec * SR)); o = np.zeros(n, np.float32); k = R.uniform(.35, 1) * sec if sec > 8 else sec
    if R.random() < (.4 if first else .92): put(o, crowd(max(1, k), R) * R.uniform(.5, 2) * loud, 0)
    if R.random() < .5: o += bed(n, R, ['talk']) * R.uniform(.1, .5) * loud
    a = int(R.uniform(.1, .5) * n); m = n - a
    for q in R.choice(['speech', 'tuning', 'string', 'drums', 'noodle', 'none', 'cheer'], int(R.integers(1, 4)), p=[.22, .16, .2, .14, .08, .08, .12]) if m > SR else []:
        g = R.uniform(.2, 1.3)
        if q == 'speech': put(o, bed(m, R, ['speech', 'talk', 'shout']) * g, a)
        if q == 'tuning': put(o, fade(clip(R, 'tuning'), .05, .2) * g, a)
        if q == 'string': put(o, hits(m, R, 'string', 1.5) * g, a)
        if q == 'drums': put(o, hits(m, R, 'drumhit', .7) * g, a)
        if q == 'noodle': put(o, noodle(m, R, src) * g, a)
        if q == 'cheer': put(o, crowd(max(1, m / SR), R) * g * loud * 1.5, a)
    return o
def pulse(x):      # beat length of a piece of music, and where a beat falls
    H = 220; e = np.abs(stft(x, SR, nperseg=1024, noverlap=1024 - H)[2]); f = np.maximum(0, np.diff(np.log(1e-3 + e), axis=1)).sum(0); f -= f.mean(); n = len(f); a = np.fft.irfft(np.abs(np.fft.rfft(f, 2 * n)) ** 2)[:n]; fps = SR / H
    lag = np.arange(int(.33 * fps), int(.75 * fps)); s = [a[l] + a[2 * l] + a[4 * l] * 1.5 + a[8 * l] for l in lag]; l = lag[int(np.argmax(s))]; j = max(range(-6, 7), key=lambda d: a[8 * l + d]); P = (8 * l + j) / 8; ph = max(range(int(P)), key=lambda p: f[p::max(1, int(round(P)))][:16].sum()); return P / fps, ph / fps
def percussive(x):
    f, t, Z = stft(x, SR, nperseg=2048, noverlap=1536); A = np.abs(Z); h = median_filter(A, (1, 31)); p = median_filter(A, (31, 1)); m = p ** 2 / (p ** 2 + (1.5 * h) ** 2 + 1e-9); return istft(Z * m, SR, nperseg=2048, noverlap=1536)[1].astype(np.float32)[:len(x)]
def opening(x, R, kind):
    a = int(R.uniform(15, 40) * SR); z = x[a:a + 24 * SR]; P, ph = pulse(z); bars = int(R.integers(2, 9)); L = int(round(4 * P * SR)); want = np.clip(bars * 4 * P, 5, 26); bars = max(1, int(round(want / 4 / P))); lv = R.uniform(.04, .16)
    if kind in ('drums', 'hat'):
        if R.random() < .6: q = percussive(z)[int(ph * SR):]; q = q[:2 * L]
        else:      # somebody else's kit, brought to the song's beat
            y = clip(R, 'drumloop'); q0, p0 = pulse(np.tile(y, 3)[:12 * SR]); r = q0 / P; r *= 2.0 ** -round(np.log2(r)); T = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', f'atempo={np.clip(r, .5, 2):.4f}', '-f', 'f32le', '-'], input=y[int(p0 * SR):].tobytes(), capture_output=True, check=True).stdout; q = np.frombuffer(T, np.float32)[:2 * L].copy(); beats = max(1, int(len(q) / P / SR)); q = q[:int(beats * P * SR)]
        if kind == 'hat': q = bp(q, 4500, 10500); lv *= .5
        y = np.tile(fade(q, .002, .004), int(bars * L / len(q)) + 2)[:bars * L]; return norm(y, lv)
    if kind == 'drone':
        n = bars * L; g = z[int(ph * SR):][:int(1.2 * SR)]; F = np.abs(np.fft.rfft(g * np.hanning(len(g)), 4 * len(g))); fr = np.fft.rfftfreq(4 * len(g), 1 / SR); b = (fr > 70) & (fr < 330); f0 = fr[b][np.argmax(F[b])]; t = np.arange(n) / SR; am = 1 + .2 * np.sin(2 * np.pi * R.uniform(.1, 5) * t)
        y = sum(np.sin(2 * np.pi * f0 * h * t * R.uniform(.999, 1.001) + R.uniform(0, 6)) / h ** R.uniform(.5, 1.5) for h in range(1, 9)); y = np.tanh(y * R.uniform(.5, 4)) + R.uniform(0, .3) * R.standard_normal(n); y = bp((y * am).astype(np.float32), 60, R.uniform(900, 5000)); return norm(y * np.minimum(1, t / R.uniform(.05, 6)).astype(np.float32), lv)
    lo, hi = dict(guitar=(180, 3500), bass=(45, 350))[kind]; q = bp(z[int(ph * SR):][:L], lo, hi); return norm(np.tile(fade(q, .003, .005), bars), lv)
def room(x, R):
    L = int(R.uniform(.4, 1.6) * SR); t = np.arange(L) / SR; ir = bp(R.standard_normal(L) * np.exp(-t * 6.9 / (L / SR)), 100, R.uniform(3000, 8000)); ir *= R.uniform(.3, 1.0) / np.sqrt(np.sum(ir ** 2)); ir[0] += 1; return fftconvolve(x, ir)[:len(x)].astype(np.float32)
def agc(x, amt):
    H = SR // 10; k = len(x) // H + 1; e = [rms(x[i * H:(i + 1) * H + 1]) if i * H < len(x) else 1e-3 for i in range(k)]; g = np.zeros(k); s = e[0]
    for i in range(k): s += (.5 if e[i] > s else .03) * (e[i] - s); g[i] = (s + 1e-3) ** -amt
    return x * np.interp(np.arange(len(x)), np.arange(k) * H, g).astype(np.float32)
for seed in range(int(sys.argv[2]), int(sys.argv[3]) + 1):
    name = f'{split}{seed}'
    if os.path.exists(f'{OUT}/sim/{name}.json'): continue
    R = np.random.default_rng([seed, split == 'test']); live = [m for m in M if m['kind'] not in ('release', 'master') and (m['song'] in TEST) == (split == 'test')]; songs = sorted({m['song'] for m in live}); R.shuffle(songs); order = songs[:min(len(songs), 8)]; unknown = set(order[:int(R.integers(1, 3))]); R.shuffle(order)
    loud = 10 ** (R.uniform(-9, 11) / 20); parts, truth, t = [], [], 0.0
    def add(y):
        global t
        parts.append(y.astype(np.float32)); t += len(y) / SR
    src = None
    for si, s in enumerate(order):
        c = [m for m in live if m['song'] == s]; m = c[R.integers(len(c))]; x = norm(dec(W + '/' + m['file'], f'atempo={R.uniform(.95, 1.05):.3f}'), .2); on = np.nonzero(np.abs(x) > .02)[0]; x = x[on[0]:on[-1]].copy(); tags = []
        keep = int(R.uniform(130, 210) * SR); x = fade(x[:keep], .001, 1.0) if len(x) > keep else x
        gap = R.uniform(8, 50) if si == 0 else .1 if R.random() < .05 else R.uniform(4, 16) if R.random() < .6 else R.uniform(16, 45); add(between(gap, R, x if src is None else src, loud, si == 0)); src = x; st = t; lead = None
        if R.random() < .2 and len(x) > 60 * SR: a = int(R.uniform(.4, .75) * len(x)); L = int(R.uniform(2, 7) * SR); x[a:a + L] *= R.uniform(0, .25); tags.append('breakdown')
        u = R.random()
        if u < .6:
            k = ['drums', 'hat', 'drone', 'guitar', 'bass'][R.choice(5, p=[.35, .15, .2, .2, .1])]
            try: lead = opening(x, R, k); tags.append(k)
            except Exception as e: print('no opening', k, repr(e)[:80])
        elif u < .72: L = int(R.uniform(5, 20) * SR); x[:L] *= np.linspace(R.uniform(.08, .3), 1, L, dtype=np.float32); tags.append('quiet')
        if R.random() < .2 and lead is None:      # sticks
            b = R.uniform(.35, .6); q = clip(R, 'sticks')[:int(.3 * SR)]; y = np.zeros(int(4 * b * SR), np.float32); [put(y, q * 2, i * b * SR) for i in range(4)]; add(y); st = t; tags.append('count-in')
        if lead is not None: x = np.concatenate([lead, x])
        x *= 10 ** (R.uniform(-2.5, 1.5) / 20)
        if gap > 3 and R.random() < .55: d = R.uniform(3, 16); y = crowd(d, R, False) * np.linspace(1, 0, int(d * SR), dtype=np.float32) ** 1.5; put(x, y * R.uniform(.3, 1.5) * loud, 0); tags.append('cheer over')       # still clapping when it starts
        if R.random() < .35: put(x, crowd(R.uniform(3, 9), R) * R.uniform(.3, 1.5) * loud, R.uniform(3, 30) * SR); tags.append('cheer in')      # they know this one
        add(x)
        if R.random() < .35: L = int(R.uniform(2, 9) * SR); z = x[-int(1.6 * SR):-int(.6 * SR)]; w = z * np.hanning(len(z)); r = np.tile(w, L // len(z) + 2); r = r + np.roll(r, len(z) // 2); add(r[:L] * np.exp(-np.arange(L) / SR / R.uniform(1.5, 5))); tags.append('ring')
        truth.append(dict(slug=s, start=st, end=t, has_ref=s not in unknown, version=m['file'], tags=tags, gap=round(gap, 1)))
    add(between(R.uniform(8, 30), R, src, loud)); a = room(np.concatenate(parts), R); n = len(a); bl = 10 ** (R.uniform(-34, -12) / 20); b = bed(60 * SR, R, ['talk']); a += np.tile(norm(b, .2 * bl), n // len(b) + 1)[:n] + R.standard_normal(n).astype(np.float32) * .0006
    a = agc(a, R.choice([0, .3, .6])); a = norm(a, .12); a = np.tanh(a * R.uniform(1, 4)); a *= .7 / np.abs(a).max()
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', f'highpass=f={R.uniform(60, 180):.0f},lowpass=f={R.uniform(5000, 10000):.0f}', '-b:a', '64k', f'{OUT}/sim/{name}.m4a'], input=a.astype(np.float32).tobytes(), check=True)
    json.dump(dict(songs=truth, loud=round(20 * np.log10(loud)), bed=round(20 * np.log10(bl))), open(f'{OUT}/sim/{name}.json', 'w'), indent=1); print(name, round(t / 60, 1), 'min', len(order), flush=True)
