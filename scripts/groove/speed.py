#!/usr/bin/env python3
"""groove picture: keep the picture straight from rim to centre.

A 200-grooves-per-inch side is 680 turns, so 10 ppm of speed mismatch twists the picture 2.45 degrees.

  speed.py measure turn.wav --mark locked        ppm for engine.js, wander, verdict
  speed.py compare day1.wav day2.wav day3.wav --mark locked      does one ppm do for every day?
  speed.py curve  cold1.wav cold2.wav cold3.wav --mark locked --out curve.json    repeatable drift -> table
  speed.py live   side.wav --device N            play a ppm-0 side locked to a once-per-turn pulse (needs sounddevice)
  speed.py spokes spokes.png                     cover for the first test disc
  speed.py twist  photo.png --centre X Y --rim-px R --used-ppm P         read the spokes: the ppm to use next

--mark says what makes the once-per-turn sound:
  locked   needle sitting in the run-out loop of any record (nothing else needed)
  sensor   something fixed beside the platter (a magnet on the platter passing a coil, or an optical sensor)
  scratch  a scratch on a playing record. The needle moves inwards across it, so its place round the platter
           moves too: about 20 degrees over a side with a pivoted arm. Shows gross wander, never a fine ppm.

Sign, everywhere, as in engine.js: ppm > 0 means the platter runs fast against the audio clock.
Results are in the clock of the interface that recorded, at the sample rate it recorded at.
"""
import argparse, json, sys, warnings
import numpy as np
from scipy import ndimage, signal
from scipy.io import wavfile

SIDE_TURNS = 680          # engine.js defaults at 200 lpi
FINE_DEG = 2.5            # the project's target, rim to centre
BOLD_DEG = 8.0            # ASSUMPTION: what a few flat shapes can stand; no disc has been cut
RPM = 100 / 3


# ---------------------------------------------------------------- finding the once-per-turn mark

def features(x, rate):
    """Audio (samples x channels) -> [(name, 4 kHz-ish signal)], block size. Clicks and slow pulses both show."""
    D = max(1, round(rate / 4000))
    n = len(x) // D * D
    out = []
    chans = {'mid': lambda b: b.sum(1), 'side': lambda b: b[:, 0] - b[:, 1]} if x.shape[1] > 1 else {'mono': lambda b: b[:, 0]}
    for name, mix in chans.items():
        hi, lo = np.empty(n // D, np.float32), np.empty(n // D, np.float32)
        step = D * 100000
        for i in range(0, n, step):                         # in pieces, to spare memory
            a = max(0, i - 2)
            s = mix(x[a:min(n, i + step)].astype(np.float32))
            d = np.abs(np.diff(s, 2, prepend=[s[0], s[0]]))[i - a:]  # second difference: music fades, clicks stay
            hi[i // D:(i + step) // D] = d.reshape(-1, D).max(1)
            lo[i // D:(i + step) // D] = s[i - a:].reshape(-1, D).mean(1)
        if hi.max() <= 0: continue
        base = ndimage.median_filter(hi, 101) + 1e-3 * hi.mean() + 1e-12
        h = np.clip(np.log(hi / base + 1e-9), 0, 3.5)
        l = lo - ndimage.uniform_filter1d(lo, int(.1 * rate / D))
        l = np.clip(l / (1.48 * np.median(np.abs(l)) + 1e-12), -20, 20)
        for k, f in (('click', h), ('pulse', l)):
            f = np.convolve(f - f.mean(), [.25, .5, .25], 'same')
            if f.std() > 0: out.append((name + ' ' + k, (f / f.std()).astype(np.float32)))
    return out, D


def coarse_period(f, P0, tol):
    """Best repeat within +-tol of P0 (blocks), over several stretches. Returns (strength, period, start)."""
    K, best = 24, (0, P0, 0)
    L = min(len(f), int(K * P0))
    for start in np.unique(np.linspace(0, len(f) - L, 7).astype(int)):
        s = f[start:start + L]; s = s - s.mean()
        F = np.fft.rfft(s, 2 * L); R = np.fft.irfft(np.abs(F) ** 2)[:L] / L
        P = np.arange(P0 * (1 - tol), P0 * (1 + tol), .1); S = np.zeros(len(P)); c = 0
        for k in range(1, 7):
            if k * P[-1] >= L * .7: break
            lag = k * P; i = lag.astype(int); u = lag - i
            S += ((1 - u) * R[i] + u * R[i + 1]) * L / (L - lag); c += 1
        if not c: raise SystemExit('Too short: record at least ten turns, and twenty minutes for a verdict.')
        S /= c; noise = 1.48 * np.median(np.abs(S - np.median(S))) + 1e-9
        j = S.argmax(); z = (S[j] - np.median(S)) / noise
        if z > best[0]: best = (z, P[j], start)
    return best


def turn_template(f, starts, M):
    rows = [f[int(round(s)):int(round(s)) + M] for s in starts if s >= 0 and round(s) + M <= len(f)]
    if len(rows) < 3: return None
    rows = np.array(rows); t = rows.mean(0); t -= t.mean()
    cut = 3 * rows.std() / np.sqrt(len(rows))
    return np.sign(t) * np.maximum(np.abs(t) - cut, 0)       # only what truly repeats


def track(f, T, s0, P):
    """Follow the template turn by turn from s0, forwards and backwards. Returns {turn: (start, z)}."""
    M, nT, sf = len(T), np.linalg.norm(T), f.std()
    marks = {}
    if nT == 0: return marks
    nz = np.flatnonzero(T); tv = T[nz]
    for sign in (1, -1):
        pos, per, k, miss = s0, P, 0, 0
        while True:
            W = int(np.ceil(P * .004 * (1 + min(miss, 5)))) + 3
            c = int(round(pos))
            if c - W < 0 or c + W + M > len(f):
                if k < 2: k += 1; pos += sign * per; continue     # the first turn may hang over the edge
                break
            shifts = np.arange(-W, W + 1)
            C = f[c + shifts[:, None] + nz[None, :]] @ tv
            j = int(C.argmax()); z = C[j] / (nT * sf)
            if z > 5 and 0 < j < 2 * W:
                a, b, d = C[j - 1], C[j], C[j + 1]
                at = c + shifts[j] + .5 * (a - d) / (a - 2 * b + d)
                if k: per += .15 * (at - pos) / (miss + 1) * sign
                marks[sign * k] = (at, z); pos, miss = at, 0
            else: miss += 1
            k += 1; pos += sign * per
            if miss > 60: break
    return marks


def repeats_within(T, skip):
    """A drum beat, mains hum or motor rumble that fits the turn also repeats inside it; a mark on the platter does not."""
    A = np.fft.irfft(np.abs(np.fft.rfft(T)) ** 2, len(T))
    return bool(A[int(skip):len(T) // 2].max() > .6 * A[0])


def find_marks(x, rate, rpm=RPM, tol=.02):
    """-> dict(turn, t (samples), feature, missed, beat). t is the same point of the platter each turn."""
    if x.ndim == 1: x = x[:, None]
    feats, D = features(x, rate)
    P0 = 60 / rpm * rate / D
    cands = sorted(((coarse_period(f, P0, tol), n, f) for n, f in feats), key=lambda c: -c[0][0])
    best = None
    for (z, P, start), name, f in cands[:3]:
        M = int(P)
        starts = start + P * np.arange(24)
        for it in range(3):                                   # grow a clean template
            T = turn_template(f, starts, M)
            if T is None or not T.any(): break
            lo = max(0, start - 2 * int(P)); seg = f[lo:start + int(26 * P)]
            m = track(seg, T, starts[0] - lo if it == 0 else starts[len(starts) // 2] - lo, P)
            if len(m) < 6: break
            k = np.array(sorted(m)); s = np.array([m[i][0] for i in k]) + lo
            P = np.polyfit(k, s, 1)[0]; starts = s
        else:
            T = turn_template(f, starts, M)
            m = track(f, T, starts[len(starts) // 2], P) if T is not None else {}
            if len(m) < 6: continue
            k = np.array(sorted(m)); s = np.array([m[i][0] for i in k])
            T = turn_template(f, s, M); m = track(f, T, s[len(s) // 2], P)   # second pass, template from the whole side
            if len(m) < 6: continue
            k = np.array(sorted(m)); s = np.array([m[i][0] for i in k]); zz = np.array([m[i][1] for i in k])
            span = k[-1] - k[0] + 1
            q = len(k) / span * min(1, span / (len(f) / P * .5)) * min(np.median(zz), 50)
            if q < 4: continue                                # noise that happened to line up
            beat = repeats_within(T, .05 * rate / D); q /= 1 + 99 * beat     # only if there is nothing better
            if best is None or q > best[0]: best = (q, k, s, name, beat, len(f) / P)
    if best is None:
        raise SystemExit('No once-per-turn sound found. Check the record is looping, the level, and --rpm.')
    q, k, s, name, beat, total = best
    t = (s + .5) * D
    # drop marks that jump away from their neighbours and come back
    e = t - np.polyval(np.polyfit(k, t, 1), k); r = e - ndimage.median_filter(e, 11, mode='nearest')
    ok = np.abs(r) < max(6 * 1.48 * np.median(np.abs(r)), 3 * D)
    k, t = k[ok], t[ok]
    return dict(turn=k - k[0], t=t, D=D, feature=name, missed=max(0, int(round(total)) - 1 - len(k)), beat=beat, rate=rate, rpm=rpm)


# ---------------------------------------------------------------- what the marks say

def arc_shift(r0=146., r1=59.64, L=230., d=215.):
    """Degrees a pivoted arm's needle moves round the platter from r0 to r1 mm (typical arm, assumed)."""
    a = lambda r: np.degrees(np.arccos((r * r + d * d - L * L) / (2 * r * d)))
    return abs(a(r1) - a(r0))


def analyse(m, mark='sensor', side_turns=SIDE_TURNS):
    n, t, rate = m['turn'].astype(float), m['t'], m['rate']
    nominal = 60 / m['rpm'] * rate
    c = np.polyfit(n, t, 1); e = t - np.polyval(c, n)
    P = c[0]
    # timing noise of one mark, from neighbours only, so slow wander is not counted
    d2 = np.diff(t, 2)[(np.diff(n)[1:] == 1) & (np.diff(n)[:-1] == 1)]
    sig = np.hypot(1.48 * np.median(np.abs(d2)) / np.sqrt(6) if len(d2) else 1e9, m['D'] / np.sqrt(12))
    s_P = np.hypot(sig / np.sqrt(((n - n.mean()) ** 2).sum()), m['D'] / 2 / (n[-1] - n[0]))  # + block rounding
    ppm = (nominal / P - 1) * 1e6; u = 2 * s_P / P * 1e6                # 95 %
    # wander: angle error left after the best steady speed, over one side's worth of turns
    grid = np.arange(int(n[-1]) + 1); deg = -np.interp(grid, n, e) / P * 360   # + = platter ahead
    sm = ndimage.uniform_filter1d(deg, min(9, len(deg)), mode='nearest')
    def pp(y):
        x = np.arange(len(y)); return np.ptp(y - np.polyval(np.polyfit(x, y, 1), x))
    W = min(side_turns, len(sm))
    twist = max(pp(sm[i:i + W]) for i in np.unique(np.linspace(0, len(sm) - W, 9).astype(int)))
    # a lasting jump between neighbouring turns: lost samples or a slipping platter
    jumps, h = [], 6
    for i in range(h, len(grid) - h):
        a, b = deg[i - h:i], deg[i:i + h]; x = np.arange(h)
        pa, pb = np.polyfit(x - h, a, 1), np.polyfit(x, b, 1)
        step = pb[1] - pa[1]
        if abs(step) > max(.25, 8 * sig / P * 360): jumps.append((abs(step), i))
    jump = max(jumps) if jumps else None
    extra = arc_shift() / 360 / SIDE_TURNS * 1e6 if mark == 'scratch' else 0
    r = dict(period_samples=P, period_unc_samples=2 * s_P, ppm=ppm, ppm_unc=u + extra, turns=int(n[-1]), found=len(n), missed=m['missed'],
             jitter_deg=sig / P * 360, wander_deg=float(twist), feature=m['feature'], rate=rate, mark=mark, warnings=[], curve_deg=sm, marks=(n, t))
    W_ = r['warnings']
    if m['beat']: W_.append('The repeat looks like a drum beat or hum, not a mark on the record. Use the run-out loop, or a stronger sensor.')
    if jump: W_.append(f'The timing jumps by {jump[0]:.1f} degrees at turn {jump[1]}: the computer lost some sound or the platter slipped. Record again.')
    if mark == 'scratch': W_.append(f'A scratch moves round under the needle as the arm swings in, so the ppm can be wrong by about {extra:.0f}. Use the run-out loop.')
    if len(n) < .5 * (n[-1] + 1): W_.append('More than half the turns were missed.')
    if rate != 44100: W_.append(f'Recorded at {rate} Hz. Record at the rate of the cutting file (44100 Hz): other rates can run off another clock.')
    total = twist + 2 * r['ppm_unc'] * 1e-6 * 360 * side_turns / 2
    r['expected_deg'] = float(total)
    if m['beat'] or jump or len(n) < .5 * (n[-1] + 1): r['verdict'] = 'record again'
    elif total > BOLD_DEG: r['verdict'] = 'not steady enough' if mark != 'scratch' or twist > BOLD_DEG else 'record again'
    elif n[-1] < .9 * side_turns: r['verdict'] = 'record longer'
    elif total > FINE_DEG: r['verdict'] = 'bold only'
    else: r['verdict'] = 'fine'
    return r


SAY = {'fine': 'STEADY ENOUGH FOR FINE PICTURES in this recording. Check again on another day before trusting it.',
       'bold only': 'BOLD PICTURES ONLY.', 'not steady enough': 'NOT STEADY ENOUGH. Use the live lock, or a drift curve if every run wanders the same way.',
       'record longer': 'NO VERDICT: record for as long as the side lasts (about 21 minutes).', 'record again': 'NO VERDICT: record again (see the note).'}


def report(r, name=''):
    p = [f"{name}", f"  one turn        {r['period_samples']:.3f} samples (+-{r['period_unc_samples']:.3f}) at {r['rate']} Hz",
         f"  use this ppm    {r['ppm']:+.1f} (+-{r['ppm_unc']:.1f})   positive = platter fast",
         f"  left over       {r['wander_deg']:.2f} degrees of twist, rim to centre, after that correction",
         f"  heard           {r['found']} of about {r['found'] + r['missed']} turns, as '{r['feature']}'"]
    p += ['  note            ' + w for w in r['warnings']] + ['  ' + SAY[r['verdict']]]
    return '\n'.join(p)


CONDITIONS = """
This holds only if:
  - the same interface, at the same sample rate, recorded this and will play the cutting file. One box has one
    clock for in and out; two boxes (or a computer's own input) differ by tens of ppm and this number is then wrong;
  - no 'drift correction' or sample-rate conversion is on, and the platter speed is not touched afterwards;
  - the cutting needle does not slow the platter. A quartz-locked motor makes up for drag; others may not.
    Repeat with a sensor while cutting a silent blank to be sure."""


def load(path):
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        try: rate, x = wavfile.read(path, mmap=True)
        except ValueError: rate, x = wavfile.read(path)       # 24-bit can't be mapped
    return (x if x.ndim > 1 else x[:, None]), rate


def measure(path, mark, rpm=RPM, side_turns=SIDE_TURNS):
    x, rate = load(path)
    return analyse(find_marks(x, rate, rpm), mark, side_turns)


def compare(rs, side_turns=SIDE_TURNS):
    """Does one ppm serve every recording? Worst twist if the average were used each time."""
    p = np.array([r['ppm'] for r in rs]); mean = p.mean()
    worst = max(steady_twist(r, mean, side_turns) for r in rs)
    return dict(ppm=float(mean), spread=float(np.ptp(p)), worst_deg=float(worst))


def steady_twist(r, ppm, side_turns=SIDE_TURNS):
    # keep the measured shape, but tilt it by the difference in ppm
    y = r['curve_deg'][:side_turns]
    return float(np.ptp(y + 360 * np.arange(len(y)) * (r['ppm'] - ppm) * 1e-6))


# ---------------------------------------------------------------- drift curve

def smooth_marks(r, side_turns=SIDE_TURNS, knot=60):
    """Time (seconds from the first mark) at which each turn starts, with single-turn noise smoothed out."""
    from scipy.interpolate import LSQUnivariateSpline
    n, t = r['marks']
    if n[-1] < side_turns: raise SystemExit(f'Need {side_turns} turns for a drift curve, heard {int(n[-1])}.')
    c = np.polyfit(n, t, 1)
    s = LSQUnivariateSpline(n, t - np.polyval(c, n), np.arange(knot, n[-1] - knot / 2, knot))
    g = np.arange(side_turns + 1.); y = s(g) + np.polyval(c, g)
    return (y - y[0]) / r['rate']


def curve(rs, side_turns=SIDE_TURNS):
    """Average drift of several runs started the same way, and how far each run is from the average of the others."""
    s = np.array([smooth_marks(r, side_turns) for r in rs]); P = s[:, -1].mean() / side_turns
    left = [float(np.ptp(s[i] - np.delete(s, i, 0).mean(0)) / P * 360) for i in range(len(s))]
    m = s.mean(0)
    return dict(turnPeriods=[round(float(v), 9) for v in np.diff(m)], leftover_deg=left, runs=len(rs))


# ---------------------------------------------------------------- live lock

class Lock:
    """Plays a side made with ppm 0 so that turn n of the file always lands on turn n of the platter.

    process(input block) -> output block, same length, same clock (one interface). Pulses are found in the
    input; an alpha-beta filter keeps the platter's phase and period; the play head is steered to it by a
    speed change of at most `limit`. A missing pulse: carry on at the last speed. A stray one: ignored."""
    TAPS = 32

    def __init__(self, side, rate=44100, rpm=RPM, alpha=.5, beta=.17, limit=.006, learn=6, settle=.35):
        self.x, self.rate, self.P = side, rate, 60 / rpm * rate      # P: one turn of the file, samples
        self.alpha, self.beta, self.limit, self.learn, self.tau = alpha, beta, limit, learn, settle * self.P
        self.now, self.pos, self.playing = 0, 0., False
        self.t = self.T = self.k = None; self.good = self.misses = 0
        self.level, self.hist, self.tail = 0., [], np.zeros(0, np.float32); self.armed = False; self.log = []

    def arm(self): self.armed = True                                 # starts at the next pulse, so discs match

    def _peaks(self, b):
        """Largest swing in each stretch that rises above half the usual pulse height; interpolated."""
        y = np.concatenate([self.tail, b]); off = self.now - len(self.tail)
        g = int(.02 * self.rate)                                      # needs 20 ms either side
        a = np.abs(y); self.level = max(self.level * .99995 ** (len(b) / 64), a.max() if len(a) else 0)
        out = []
        for i in np.flatnonzero(a > .5 * self.level) if self.level > 0 else []:
            if i < g or i >= len(y) - g: continue
            if out and i - out[-1] < g: continue
            w = a[i - g:i + g]; j = i - g + int(w.argmax())
            if j == i or (j > i and not (out and j - out[-1] < g)): out.append(j)
        res = []
        for j in out:
            if not 0 < j < len(y) - 1: continue
            p, q, r = a[j - 1], a[j], a[j + 1]; den = p - 2 * q + r
            res.append(off + j + (.5 * (p - r) / den if den else 0))
        self.tail = y[-2 * g:]
        return res

    def _pulse(self, t):
        if self.hist and t - self.hist[-1] < .02 * self.rate: return
        if self.T is None:                                           # learn: last three gaps must agree
            self.hist.append(t); h = np.diff(self.hist[-(self.learn + 1):])
            if len(h) >= self.learn and np.ptp(h) < .01 * self.P and abs(h.mean() / self.P - 1) < .03:
                self.T, self.t, self.k = h.mean(), t, 0
            return
        n = round((t - self.t) / self.T); e = t - self.t - n * self.T
        if n < 1 or abs(e) > .004 * self.P * (1 + min(n - 1, 5)): return
        if abs(self.T / self.P - 1) > .05: raise RuntimeError('platter speed lost')
        self.t += n * self.T + self.alpha * e; self.T += self.beta * e / n; self.k += n; self.hist = [t]
        self.log.append((t, self.T, e))

    def process(self, b):
        b = np.asarray(b, np.float32)
        for t in self._peaks(b): self._pulse(t)
        n = len(b); out = np.zeros(n, np.float32); i0 = self.now; self.now += n
        if self.T is None: return out
        if not self.playing:
            if not self.armed: return out
            nxt = self.k + int(np.floor((i0 - self.t) / self.T)) + 1; s = self.t + (nxt - self.k) * self.T
            if s >= i0 + n: return out
            self.playing, self.k0 = True, nxt; lead = max(0, int(np.ceil(s - i0))); self.pos = 0.
        else: lead = 0
        want = self.P * (self.k - self.k0 + (i0 + lead - self.t) / self.T)
        fix = np.clip((want - self.pos) / self.tau, -self.limit, self.limit)
        speed = self.P / self.T + fix
        q = self.pos + speed * np.arange(n - lead); self.pos += speed * (n - lead)
        if self.x is not None: out[lead:] = resample(self.x, q)
        return out


_BETA = 9.0
def resample(x, q, taps=Lock.TAPS):
    """Samples of x at fractional places q: windowed sinc, exact fractions, no table."""
    h = taps // 2; i = np.floor(q).astype(np.int64); o = np.arange(-h + 1, h + 1)
    d = (q - i)[:, None] - o; w = np.sinc(d) * np.i0(_BETA * np.sqrt(np.maximum(0, 1 - (d / h) ** 2))) / np.i0(_BETA)
    j = i[:, None] + o; ok = (j >= 0) & (j < len(x))
    return ((np.where(ok, x[np.clip(j, 0, len(x) - 1)], 0) * w).sum(1)).astype(np.float32)


def live(path, device, block=1024):
    """Untested on real hardware: only the loop above has been simulated."""
    try: import sounddevice as sd
    except ImportError: raise SystemExit('The live lock needs the sounddevice package: pip install sounddevice')
    x, rate = load(path); full = np.iinfo(x.dtype).max if x.dtype.kind == 'i' else 1.; x = x[:, 0].astype(np.float32) / full
    lock, bad = Lock(x, rate), []
    def cb(i, o, frames, time, status):
        if status: bad.append((lock.now / rate, str(status)))
        o[:] = lock.process(i[:, 0])[:, None]
    with sd.Stream(samplerate=rate, blocksize=block, device=device, channels=(1, 2), callback=cb):
        print('Listening for the once-per-turn pulse...')
        while lock.T is None: sd.sleep(200)
        print(f'Locked: {(lock.P / lock.T - 1) * 1e6:+.0f} ppm.'); input('Press Enter to start; sound begins at the next pulse. ')
        lock.arm()
        while lock.pos < len(x): sd.sleep(500)
    if bad: print('THE COMPUTER LOST SOUND, so the picture has a step in it, at seconds:', [round(b[0]) for b in bad])


# ---------------------------------------------------------------- spokes: reading twist from a photo

def spoke_cover(n=1500, spokes=12, width=3., heavy=8.):
    """White spokes on black, every 30 degrees, the 12 o'clock one heavier. Goes through make_side.js as a cover."""
    y, x = np.mgrid[:n * 2, :n * 2] / (n * 2) - .5 + 1 / (4 * n)
    a = np.degrees(np.arctan2(-x, -y)) % 360                          # anticlockwise from 12, as engine.js
    gap = 360 / spokes; d = np.abs((a + gap / 2) % gap - gap / 2); top = np.minimum(a, 360 - a) < gap / 2
    im = (d < np.where(top, heavy, width) / 2) * 255.
    return im.reshape(n, 2, n, 2).mean((1, 3)).astype(np.uint8)


def unwrap(img, centre, rim_px, rim_mm=146., r_in=60., r_out=145.5, rows=340, cols=1440):
    """Photo -> polar picture: row 0 is the rim, columns run anticlockwise from 12 o'clock. rim_px: rim_mm in pixels."""
    r = np.linspace(r_out, r_in, rows); a = np.arange(cols) / cols * 2 * np.pi
    k = rim_px / rim_mm * r[:, None]
    p = ndimage.map_coordinates(img.astype(np.float32), [centre[1] - k * np.cos(a), centre[0] - k * np.sin(a)], order=1, mode='nearest')
    return p, r


def twist_from_polar(polar, radii_mm, pitch=25.4 / 200, r_first=146., spokes=12, max_ppm=3000, harmonics=6):
    """Spokes in an unwrapped picture -> dict(ppm, unc, twist_deg, curve). ppm is what is left over: add it to the ppm used.

    A fast platter lands each turn's spoke further anticlockwise, by 360 * turns * ppm / 1e6 degrees."""
    p = np.asarray(polar, float); turns = (r_first - np.asarray(radii_mm, float)) / pitch
    w = max(3, p.shape[1] // spokes)
    # even out the lamp's glare along each groove; then only the spokes' own harmonics count
    m = ndimage.uniform_filter1d(p, w, axis=1, mode='wrap'); s = np.sqrt(ndimage.uniform_filter1d((p - m) ** 2, w, axis=1, mode='wrap')) + 1e-3 * p.std() + 1e-9
    F = np.fft.fft((p - m) / s, axis=1)[:, spokes * np.arange(1, harmonics + 1)]
    F /= np.sqrt((np.abs(F) ** 2).sum(1, keepdims=True)) + 1e-9
    k = spokes * np.arange(1, harmonics + 1)
    def score(q, rows=slice(None)):
        ph = np.exp(2j * np.pi * np.outer(turns[rows], k) * q * 1e-6)   # undo the twist
        return (np.abs((F[rows] * ph).sum(0)) ** 2).sum()
    span = np.ptp(turns); step = 1e6 / span / k[-1] / 4
    Q = np.arange(-max_ppm, max_ppm + step, step); S = np.array([score(q) for q in Q]); j = S.argmax()
    fine = np.linspace(Q[j] - step, Q[j] + step, 201); q = fine[np.argmax([score(v) for v in fine])]
    # band by band: where the spokes sit once the average twist is taken out
    A = (F * np.exp(2j * np.pi * np.outer(turns, k) * q * 1e-6)); mean = A.sum(0)
    bands = np.array_split(np.arange(len(turns)), 17); g = np.linspace(-180 / spokes, 180 / spokes, 601)
    off, good = [], []
    for b in bands:
        c = (A[b].sum(0) * mean.conj() / (np.abs(mean) + 1e-9))
        v = np.real(np.exp(1j * np.radians(np.outer(g, k))) @ c); off.append(g[v.argmax()]); good.append(v.max() / len(b))
    off = np.array(off); tb = np.array([turns[b].mean() for b in bands])
    c, cov = np.polyfit(tb, off, 1, cov=True); q += c[0] / 360 * 1e6; unc = 2 * np.sqrt(cov[0, 0]) / 360 * 1e6
    rest = off - np.polyval(c, tb)
    clear = float(S[j] / np.median(S))
    return dict(ppm=float(q), unc=float(unc), twist_deg=float(q * 360e-6 * SIDE_TURNS), bent_deg=float(np.ptp(rest)), clear=clear,
                readable=bool(clear > 20 and abs(q) < max_ppm * .98), curve=list(zip(tb.round(1).tolist(), (q * 360e-6 * tb + rest).round(2).tolist())))


# ---------------------------------------------------------------- command line

def main(argv=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = a.add_subparsers(dest='cmd', required=True)
    for c in ('measure', 'compare', 'curve'):
        s = sub.add_parser(c); s.add_argument('wav', nargs='+'); s.add_argument('--mark', required=True, choices=['locked', 'sensor', 'scratch'])
        s.add_argument('--rpm', type=float, default=RPM); s.add_argument('--turns', type=int, default=SIDE_TURNS); s.add_argument('--out')
    s = sub.add_parser('live'); s.add_argument('wav'); s.add_argument('--device', type=int)
    s = sub.add_parser('spokes'); s.add_argument('png')
    s = sub.add_parser('twist'); s.add_argument('photo'); s.add_argument('--centre', nargs=2, type=float, required=True)
    s.add_argument('--rim-px', type=float, required=True, help='pixels from the centre to the first modulated groove (146 mm)')
    s.add_argument('--used-ppm', type=float, default=0); s.add_argument('--lpi', type=float, default=200)
    o = a.parse_args(argv)
    if o.cmd == 'live': return live(o.wav, o.device)
    from PIL import Image
    if o.cmd == 'spokes': return Image.fromarray(spoke_cover()).save(o.png)
    if o.cmd == 'twist':
        r = twist_from_polar(*unwrap(np.asarray(Image.open(o.photo).convert('L')), o.centre, o.rim_px), pitch=25.4 / o.lpi)
        if not r['readable']: raise SystemExit('The spokes cannot be read in this photo.')
        new = ((1 + o.used_ppm * 1e-6) * (1 + r['ppm'] * 1e-6) - 1) * 1e6
        print(f"twist, rim to centre  {r['twist_deg']:+.1f} degrees anticlockwise\nleft-over error       {r['ppm']:+.1f} ppm (+-{r['unc']:.1f})\nuse next time         {new:+.1f} ppm\nbend after that       {r['bent_deg']:.1f} degrees")
        if r['unc'] > 3: print('Not sharp enough to trust: take the photo from straight above, or the platter speed wandered during the cut (see the bend).')
        return
    rs = []
    for w in o.wav:
        r = measure(w, o.mark, 100 / 3 if abs(o.rpm - 33.3) < .1 else o.rpm, o.turns); r['rpm'] = RPM if abs(o.rpm - 33.3) < .1 else o.rpm
        rs.append(r); print(report(r, w))
    if o.cmd == 'compare' and len(rs) > 1:
        c = compare(rs, o.turns); d = c['worst_deg']; bad = any(r['verdict'] not in ('fine', 'bold only', 'not steady enough') for r in rs)
        print(f"\none setting for all: {c['ppm']:+.1f} ppm; the recordings differ by {c['spread']:.1f} ppm; worst twist {d:.2f} degrees\n" +
              ('NO VERDICT: at least one recording has to be made again.' if bad else 'FINE PICTURES' if d <= FINE_DEG else 'BOLD ONLY' if d <= BOLD_DEG else 'NOT WITH ONE SETTING: measure on the day, or use the live lock'))
    if o.cmd == 'curve':
        if len(rs) < 2: raise SystemExit('A drift curve needs at least two runs started the same way.')
        c = curve(rs, o.turns); d = max(c['leftover_deg'])
        print(f"\neach run against the average of the others: worst {d:.2f} degrees -> " + ('the drift repeats; the table is usable' if d <= FINE_DEG else 'usable for bold pictures only' if d <= BOLD_DEG else 'it does not repeat; use the live lock'))
        if o.out: json.dump(c, open(o.out, 'w'))
    elif o.out:
        json.dump([{k: v for k, v in r.items() if k not in ('marks', 'curve_deg')} for r in rs], open(o.out, 'w'), indent=1)
    print(CONDITIONS)


if __name__ == '__main__': main()
