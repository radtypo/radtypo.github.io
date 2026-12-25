"""Pretend turntables and recordings for test_speed.py.

EVERY NUMBER HERE IS AN ASSUMPTION, chosen to be harsh, not a measurement of any machine. Loosely guided by:
quartz direct drive wow and flutter 0.015 % (technics.com, SP-10R); a hobbyist's belt drive 0.28 % off and
speeding up as it warms (forum post); sound cards 50-100 ppm off (baudline.com)."""
import numpy as np
P0 = 1.8

KINDS = {  # offset ppm, warm-up ppm (and time constant s), random walk ppm per sqrt(minute), wow (fraction, Hz), flutter
    'quartz': dict(off=30, warm=1.5, tau=400, walk=.15, wow=(1.5e-4, .5556), flutter=(1e-4, 8.)),
    'servo':  dict(off=-900, warm=150, tau=500, walk=25, wow=(4e-4, .5556), flutter=(3e-4, 6.)),
    'belt':   dict(off=2500, warm=2000, tau=480, walk=100, wow=(1.2e-3, .47), flutter=(5e-4, 5.)),
}


class Platter:
    """angle(t) in turns, against the audio clock."""
    def __init__(self, kind, seconds, seed=0, **over):
        k = dict(KINDS[kind], **over); g = np.random.default_rng(seed); dt = .01; self.t = t = np.arange(0, seconds + 5, dt)
        walk = np.cumsum(g.normal(0, k['walk'] * np.sqrt(dt / 60), len(t)))
        slow = (k['off'] - k['warm'] * np.exp(-t / k['tau']) + walk) * 1e-6
        self.a = np.concatenate([[0], np.cumsum(1 + slow)[:-1]]) * dt / P0
        for amp, f in (k['wow'], k['flutter']): self.a = self.a + amp * np.sin(2 * np.pi * f * t + g.uniform(0, 6)) / (2 * np.pi * f) / P0
    def angle(self, t): return np.interp(t, self.t, self.a)
    def when(self, a): return np.interp(a, self.a, self.t)
    def ppm(self, n):
        """Best steady ppm over turns 0..n and the twist left (degrees), straight from the truth."""
        k = np.arange(n + 1); s = self.when(k + .3); c = np.polyfit(k, s, 1); e = s - np.polyval(c, k)
        return (P0 / c[0] - 1) * 1e6, np.ptp(np.convolve(e, np.ones(9) / 9, 'valid')) / P0 * 360


def record(p, seconds, rate=44100, mark='locked', seed=0, music=0., missing=0., scratches=1, hiss=.003, drums=0, hum=0, lost=None):
    """Stereo int16 recording of a platter."""
    g = np.random.default_rng(seed); n = int(seconds * rate); L = np.zeros(n, np.float32); R = np.zeros(n, np.float32)
    # the same crackle every turn, as a run-out loop gives: 40 small ticks
    ticks = [(g.uniform(0, 1), g.choice([-1, 1]) * g.exponential(.02), g.choice([-1, 1])) for _ in range(40)] if mark == 'locked' else \
            [(.3 + .11 * j, .5 / (j + 1), -1) for j in range(scratches)] if mark == 'scratch' else [(.3, .4, 1)]
    if mark == 'sensor': u = np.arange(-600, 600) / 200.; shape = -u * np.exp(-u * u / 2) * 1.65          # coil: 27 ms swing
    else: u = np.arange(-4, 40); shape = np.where(u >= 0, np.exp(-np.maximum(u, 0) / 5.) * np.cos(np.maximum(u, 0) * 1.1), 0)
    turns = int(p.angle(seconds)) + 1
    for a, amp, side in ticks:
        for w in p.when(np.arange(turns) + a) * rate:
            if g.random() < missing: continue
            i = int(w); s = i + u.astype(int) if mark != 'sensor' else i + np.arange(-600, 600)
            if s[0] < 0 or s[-1] >= n: continue
            v = np.interp(s - w, u if mark != 'sensor' else np.arange(-600, 600), shape) * amp * g.uniform(.7, 1.2)
            L[s] += v; R[s] += side * v * .8
    for i in range(0, n, 1 << 20):
        m = min(1 << 20, n - i); t = (i + np.arange(m)) / rate
        x = g.normal(0, hiss, (2, m)).astype(np.float32) + .02 * np.sin(2 * np.pi * 27 * t) + hum * np.sin(2 * np.pi * 50 * t)               # hiss and motor rumble
        x += (g.random(m) < 5 / rate) * g.normal(0, .15, m)                                               # stray crackle, 5 a second
        if music:
            beat = .5 * (1 + np.sin(2 * np.pi * .13 * t)); x += music * (.3 * np.sin(2 * np.pi * 110 * t) * beat + .2 * np.sin(2 * np.pi * 1400 * t + 3 * np.sin(5 * t)))
            x += music * .25 * g.normal(0, 1, m) * np.exp(-((t * 1.93) % 1) * 12)                          # 116 a minute, hats
        if drums: x += drums * g.normal(0, 1, m) * np.exp(-((t * drums_hz) % 1) * 200)
        L[i:i + m] += x[0]; R[i:i + m] += x[1]
    y = np.stack([L, R], 1)
    if lost: y = np.delete(y, slice(int(lost[0] * rate), int(lost[0] * rate) + lost[1]), 0)
    return (np.clip(y, -1, 1) * 32767).astype(np.int16)

drums_hz = 4 / 1.8          # 133.3 beats a minute: exactly four to a turn, the worst case
