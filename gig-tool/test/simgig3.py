# Harsher fake gigs with many kinds of between-song sound. simgig2.py 200,201,...
import sys, json, os, subprocess, numpy as np
from scipy.signal import fftconvolve, butter, sosfilt, lfilter
W = os.environ['GIG_WORK']; SP = os.environ['SPEECH']; SR = 22050
M = [m for m in json.load(open(W + '/manifest.json')) if os.path.exists(W + '/' + m['file'])]
def dec(f, af='anull'):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-af', af, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).copy()
def bp(x, lo, hi): return sosfilt(butter(2, [lo, min(hi, SR / 2 - 50)], 'band', fs=SR, output='sos'), x)
def rms(x): return float(np.sqrt(np.mean(x ** 2) + 1e-12))
def norm(x, r): return x * (r / rms(x))
TALK = ["thanks very much, that one was called something we wrote last winter", "how are you all doing tonight, is everybody alright", "this next one is a new one, so be gentle", "can we get a wee bit more guitar in the monitors please", "we have records and t shirts at the back, come and say hello",
  "hold on a second, I have broken a string, talk among yourselves", "one two, one two, check", "cheers, cheers. it's great to be here, thank you to the other bands", "right. what are we doing next. oh aye", "this is our last song, thanks for coming out, get home safe", "does anybody have a tuner I could borrow, mine has died on me", "somebody buy that man a drink"]
VO = ['en-gb', 'en-us', 'en-gb-scotland', 'en-gb-x-rp', 'en-gb+f2', 'en-us+f4', 'en-gb+m5', 'en-gb-x-gbclan+m3']
def say(R):
    k, v, s = R.integers(len(TALK)), VO[R.integers(len(VO))], int(R.choice([130, 160, 190])); p = f'{SP}/{k}_{v}_{s}.wav'
    if not os.path.exists(p): subprocess.run(['espeak-ng', '-v', v, '-s', str(s), '-p', str(30 + 7 * (k % 6)), '-w', p, TALK[k]], check=True)
    return norm(dec(p), 0.2)
def fill(n, make, R, gap=0.3):
    o = np.zeros(n, np.float32); p = 0
    while p < n:
        y = make(); k = min(len(y), n - p); o[p:p + k] += y[:k]; p += int(len(y) + SR * gap * R.exponential())
    return o
def babble(n, R, voices=10):
    o = np.zeros(n, np.float32)
    for _ in range(voices): y = fill(n, lambda: say(R), R, 1.0); o += np.roll(y, R.integers(n)) * R.uniform(.3, 1)
    return norm(bp(o, 150, 5000), .1)
def slow(n, R, sec=2.0):   # slowly wandering gain
    k = max(3, int(n / SR / sec) + 3); return np.interp(np.arange(n), np.linspace(0, n, k), R.uniform(.25, 1, k)).astype(np.float32)
def hiss(n, R): return norm(bp(R.standard_normal(n).astype(np.float32), R.uniform(80, 400), R.uniform(1500, 6000)) * slow(n, R), .1)
def claps(n, R, dens=60):
    o = np.zeros(n, np.float32); L = int(.03 * SR)
    for p in R.integers(0, max(1, n - L), int(n / SR * dens)):
        f = R.uniform(700, 2500); t = np.arange(L) / SR; o[p:p + L] += R.uniform(.1, 1) * np.exp(-t * R.uniform(120, 400)) * (R.standard_normal(L) * .7 + .5 * np.sin(2 * np.pi * f * t))
    env = np.minimum(1, np.arange(n) / (.3 * SR)) * np.exp(-np.arange(n) / max(1, n) * R.uniform(.5, 3)); return norm(o * env, .1).astype(np.float32)
def cheer(n, R):
    o = np.zeros(n, np.float32)
    for _ in range(int(R.integers(2, 12))):
        L = int(R.uniform(.5, 2) * SR); 
        if L >= n: continue
        p = R.integers(0, n - L); t = np.arange(L) / SR; f = R.uniform(200, 700) * (1 + .3 * np.sin(np.pi * t / t[-1])); ph = 2 * np.pi * np.cumsum(f) / SR
        o[p:p + L] += np.hanning(L) * sum(np.sin(h * ph) / h for h in range(1, 7)) * R.uniform(.2, 1)
    return norm(o + .2 * hiss(n, R), .1)
def pluck(f, sec, R):
    N = int(SR / f); b = R.uniform(-1, 1, N); x = np.zeros(int(sec * SR)); x[:N] = b; a = np.zeros(N + 2); a[0] = 1; a[N] = -.498; a[N + 1] = -.498; return lfilter([1], a, x).astype(np.float32)
def tuning(n, R):
    def one():
        f = 440 * 2 ** ((R.choice([40, 45, 50, 55, 59, 64, 28, 33]) - 69) / 12) * R.uniform(.97, 1.03); return pluck(f, R.uniform(.8, 3), R) * R.uniform(.3, 1)
    return norm(fill(n, one, R, .5), .15)
def noodle(n, R, src):       # bits cut out of a song, in thin guitar bands
    def one():
        L = int(R.uniform(1, 5) * SR); p = R.integers(0, len(src) - L); return norm(bp(src[p:p + L], 150, 4000) * np.minimum(1, np.minimum(np.arange(L), np.arange(L)[::-1]) / 400), .2) * R.uniform(.3, 1)
    return fill(n, one, R, 1.5)
def drums(n, R):
    def one():
        t = np.arange(int(R.uniform(.15, .5) * SR)) / SR
        return (np.exp(-t * 12) * np.sin(2 * np.pi * (50 * t + 8 * (1 - np.exp(-t * 30)))) if R.random() < .5 else np.exp(-t * 18) * R.standard_normal(len(t)) * .5).astype(np.float32) * R.uniform(.3, 1)
    return fill(n, one, R, 1.2)
def burst(sec, R):      # a crowd going up: sharp attack, long fall, energy in the voice range, howls and whistles
    n = int(sec * SR); t = np.arange(n) / SR; c = R.uniform(900, 1900); o = norm(bp(R.standard_normal(n).astype(np.float32), c / 1.6, c * 1.9), .1)
    for _ in range(int(R.integers(8, 40))):
        L = int(R.uniform(.4, 2.2) * SR); 
        if L >= n: continue
        p = int(R.random() ** 1.5 * (n - L)); u = np.arange(L) / SR; f = (R.uniform(1800, 3200) if R.random() < .2 else R.uniform(600, 1500)) * (1 + R.uniform(-.2, .3) * np.sin(np.pi * u / u[-1])); o[p:p + L] += np.hanning(L) * np.sin(2 * np.pi * np.cumsum(f) / SR) * R.uniform(.02, .2)
    env = np.minimum(1, t / R.uniform(.1, 1.2)) * np.exp(-t / R.uniform(.2, .6) / sec); return norm(o, .2).astype(np.float32) * env.astype(np.float32)
def layered(x, R):       # the band builds up: a loop of the opening bars by one instrument, before the song as recorded
    b = R.uniform(1.6, 3.2) * R.integers(1, 4); L = int(b * SR); a = R.integers(0, int(8 * SR)); lp = x[a:a + L].copy(); k = R.random()
    lo, hi = (180, 3500) if k < .5 else (45, 350) if k < .75 else (1500, 9000); lp = norm(bp(lp, lo, hi), R.uniform(.05, .16)); r = max(1, int(R.uniform(5, 38) / b)); return np.tile(lp * np.minimum(1, np.minimum(np.arange(L), np.arange(L)[::-1]) / 200), r).astype(np.float32), ['guitar', 'bass', 'sticks'][0 if k < .5 else 1 if k < .75 else 2]
def gapsound(sec, R, src, level):
    n = int(sec * SR); o = np.zeros(n, np.float32)
    k = min(n, int(R.uniform(2, 12) * SR)); a = R.uniform(.5, 2) * level
    if R.random() < .85: o[:k] += claps(k, R, R.uniform(5, 120)) * a
    if R.random() < .6: o[:k] += cheer(k, R) * a
    for _ in range(int(R.integers(0, 3)) if loudcrowd else 0):
        y = burst(R.uniform(5, 16), R) * R.uniform(.4, 2.2); p = 0 if _ == 0 else int(R.random() * n); y = y[:n - p]; y = y * np.minimum(1, np.arange(len(y))[::-1] / SR / 2); o[p:p + len(y)] += y
    rest = n - k // 2
    if rest > 2 * SR:
        kinds = R.choice(['talk', 'noodle', 'tune', 'drums', 'none'], R.integers(1, 3), p=[.45, .15, .15, .1, .15])
        for q in kinds:
            y = {'talk': lambda: fill(rest, lambda: say(R), R, 1) * R.uniform(.3, 1), 'noodle': lambda: noodle(rest, R, src) * R.uniform(.2, .7), 'tune': lambda: tuning(rest, R) * R.uniform(.2, .8), 'drums': lambda: drums(rest, R) * R.uniform(.2, .9), 'none': lambda: 0}[q]()
            o[n - rest:] += y
    return o
def room(x, R):
    L = int(R.uniform(.4, 1.6) * SR); t = np.arange(L) / SR; ir = R.standard_normal(L) * np.exp(-t * 6.9 / (L / SR)) ; ir = bp(ir, 100, R.uniform(3000, 8000)); ir *= R.uniform(.3, 1.0) / np.sqrt(np.sum(ir ** 2)); ir[0] += 1; return fftconvolve(x, ir.astype(np.float32))[:len(x)].astype(np.float32)
def agc(x, amt):
    H = SR // 10; k = len(x) // H + 1; e = np.array([rms(x[i * H:(i + 1) * H + 1]) if i * H < len(x) else 1e-3 for i in range(k)]); g = np.zeros(k); s = e[0]
    for i in range(k): s += (.5 if e[i] > s else .03) * (e[i] - s); g[i] = (s + 1e-3) ** -amt
    return x * np.interp(np.arange(len(x)), np.arange(k) * H, g).astype(np.float32)
for seed in map(int, sys.argv[1].split(',')):
    if os.path.exists(f'{W}/sim/w{seed}.json'): continue
    R = np.random.default_rng(seed); live = [m for m in M if m['kind'] not in ('release', 'master')]; rel = [m for m in M if m['kind'] == 'release']
    songs = sorted({m['song'] for m in live}); R.shuffle(songs); N = int(R.integers(7, 10)); nu = int(R.integers(1, 4)); order = songs[:N]; unknown = set(order[:nu]); R.shuffle(order)
    crowdy = R.uniform(.1, 1.2); loudcrowd = R.random() < .6; parts, truth, ev = [], [], []; t = 0
    def add(y):
        global t
        parts.append(y.astype(np.float32)); t += len(y) / SR
    pre = R.uniform(10, 90); pa = R.random() < .4; other = dec(W + '/' + next(m for m in rel if m['song'] == songs[N])['file'])
    y = gapsound(pre, R, other, crowdy)
    if pa: p0 = R.integers(0, max(1, len(other) - len(y) - 1)); z = other[p0:p0 + len(y)]; y[:len(z)] += bp(norm(z, .2), 80, 5000) * R.uniform(.1, .4) * np.minimum(1, np.arange(len(z))[::-1] / SR / 2)
    add(y); ev.append(['pa' if pa else 'pre', 0, t])
    for si, s in enumerate(order):
        c = [m for m in live if m['song'] == s]; m = c[R.integers(len(c))]; x = norm(dec(W + '/' + m['file'], f'atempo={R.uniform(.94, 1.06):.3f}'), .2)
        on = np.nonzero(np.abs(x) > .02)[0]; x = x[on[0]:on[-1]]; tags = []
        if R.random() < .2 and len(x) > 120 * SR:   # a different structure: a stretch dropped or an early one repeated
            a = R.integers(20 * SR, len(x) // 2); L = int(R.uniform(10, 40) * SR); x = np.concatenate([x[:a], x[a + L:]]) if R.random() < .5 else np.concatenate([x[:a + L], x[a:]]); tags.append('restructured')
        if R.random() < .2:       # breakdown or stop
            a = int(R.uniform(.35, .75) * len(x)); L = int(R.uniform(2, 9) * SR); g = np.ones(len(x), np.float32); g[a:a + L] = R.uniform(0, .25); x = x * g; tags.append(f'breakdown {L / SR:.0f}s')
        if R.random() < .2: L = int(R.uniform(5, 20) * SR); x[:L] *= np.linspace(R.uniform(.1, .4), 1, L).astype(np.float32); tags.append('quiet intro')
        if R.random() < .12:      # false start
            L = int(R.uniform(3, 12) * SR); fs = t; add(x[:L] * np.minimum(1, np.arange(L)[::-1] / 2000)); add(gapsound(R.uniform(4, 12), R, x, crowdy * .5)); tags.append('false start'); ev.append(['false', fs, t])
        if R.random() < .3:       # count-in with sticks
            b = R.uniform(.35, .6); y = np.zeros(int(4 * b * SR), np.float32); q = np.exp(-np.arange(800) / 90) * np.sin(np.arange(800) * 2 * np.pi * 2200 / SR) * .4
            for i in range(4): y[int(i * b * SR):int(i * b * SR) + 800] += q[:len(y) - int(i * b * SR)]
            add(y); tags.append('count-in')
        st = t
        if R.random() < .35: y, w = layered(x, R); tags.append(f'layered {w} {len(y) / SR:.0f}s'); x = np.concatenate([y, x])
        elif R.random() < .3: q = int(R.uniform(3, 14) * SR); x[:q] = bp(x[:q], 200, 3000) * R.uniform(.3, .8); tags.append('thin opening')
        x = x * 10 ** (R.uniform(-2.5, 1.5) / 20)
        for q in range(int(R.integers(0, 4)) if loudcrowd else 0):      # they know this one
            y = burst(R.uniform(4, 14), R) * R.uniform(.3, 1.8); p = int((R.uniform(0, 12) if q < 2 else R.uniform(12, 90)) * SR); y = y[:len(x) - p]; x[p:p + len(y)] += y
        add(x); en = t
        if R.random() < .2:
            L = int(R.uniform(4, 18) * SR); tt = np.arange(L) / SR; add(.2 * sum(np.sin(2 * np.pi * f * tt) * a for f, a in zip(R.uniform(200, 1800, 3), R.uniform(.1, .7, 3))) * np.exp(-tt / R.uniform(3, 10)) * np.minimum(1, tt * 2)); tags.append('feedback')
        if R.random() < .4: L = int(R.uniform(3, 14) * SR); z = parts[-1][-int(1.5 * SR):-int(.5 * SR)]; ring = np.tile(z * np.hanning(len(z)), 2 * L // len(z) + 1)[:L]; ring = ring + np.roll(ring, len(z) // 2); tt = np.arange(L) / SR; add(ring * np.exp(-tt / R.uniform(2, 6))); tags.append('ring')
        truth.append(dict(slug=s, start=st, end=en, has_ref=s not in unknown, version=m['file'], tags=tags))
        if si == N - 1: gl = R.uniform(10, 60)
        else: u = R.random(); gl = 0.05 if u < .05 else R.uniform(.8, 4) if u < .2 else R.uniform(4, 20) if u < .75 else R.uniform(20, 60)
        truth[-1]['gap'] = round(gl, 1); add(gapsound(gl, R, x, crowdy))
    a = room(np.concatenate(parts), R); n = len(a); bed = np.zeros(n, np.float32); bl = 10 ** (R.uniform(-32, -10) / 20)
    seg = 60 * SR; b1 = babble(seg, R); b2 = hiss(seg, R); mx = R.uniform(0, 1); loop = b1 * mx + b2 * (1 - mx); bed = np.tile(loop, n // seg + 1)[:n] * slow(n, R, 15)
    a = a + norm(bed, .2 * bl) + R.standard_normal(n).astype(np.float32) * .0006
    a = agc(a, R.choice([0, .3, .6])); a = norm(a, .12); a = np.tanh(a * R.uniform(1, 4)); a *= .7 / max(1e-6, np.abs(a).max())
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', f'highpass=f={R.uniform(60, 180):.0f},lowpass=f={R.uniform(5000, 10000):.0f}', '-b:a', '64k', f'{W}/sim/w{seed}.m4a'], input=a.astype(np.float32).tobytes(), check=True)
    json.dump(dict(songs=truth, events=ev, bed=round(20 * np.log10(bl)), crowd=round(crowdy, 2)), open(f'{W}/sim/w{seed}.json', 'w'), indent=1); print(seed, round(t / 60, 1), 'min', N, nu, 'bed', round(20 * np.log10(bl)), flush=True)
