"""python3 scripts/groove/tests/test_speed.py   (three to five minutes; pretend turntables, see simplatter.py)"""
import json, os, shutil, subprocess, sys, unittest
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [os.path.dirname(HERE), HERE]
import speed, simplatter as S

SIDE = 1236


def run(kind, seconds=SIDE, seed=1, over={}, **kw):
    p = S.Platter(kind, seconds, seed, **over); x = S.record(p, seconds, seed=seed, **kw)
    return p, speed.analyse(speed.find_marks(x, 44100), kw.get('mark', 'locked'))


def lock_run(kind, seed=1, jitter=1e-4, latency=.06, missing=0., stray=0, stray_level=.4, block=1024):
    """Twist left by the live lock, turn by turn, in degrees; the pulse sound goes through the real detector."""
    rate, sec = 44100, 1240; p = S.Platter(kind, sec + 5, seed); g = np.random.default_rng(seed); n = sec * rate
    x = g.normal(0, .01, n).astype(np.float32); u = np.arange(-600, 600); v = u / 200; sh = -v * np.exp(-v * v / 2) * 1.65; sh[sh < 0] *= .8
    for w in p.when(np.arange(1, int(p.angle(sec)))) * rate:
        if g.random() < missing: continue
        w += g.normal(0, jitter * rate); s = int(w) + u
        if s[-1] < n: x[s] += np.interp(s - w, u, sh) * .4 * g.uniform(.85, 1.1)
    for i in g.integers(0, n - 10, stray): x[i:i + 5] += stray_level
    L = speed.Lock(None, rate); L.arm(); T, Q, V = [], [], []
    for i in range(0, n - block, block):
        a = L.pos; L.process(x[i:i + block])
        if L.playing and a > 0: T.append(i / rate + latency); Q.append(a); V.append((L.pos - a) / block)
        if L.pos > 680 * L.P: break
    T, Q = np.array(T), np.array(Q); e = (p.angle(T) - Q / L.P) * 360; k = (Q / L.P).astype(int)
    return np.ptp([e[k == j].mean() for j in range(k.max())]), np.ptp(e), np.array(V), p.ppm(680)[1]


class Calibration(unittest.TestCase):
    def test_run_out_loop(self):
        p, r = run('quartz'); true, _ = p.ppm(r['turns'])
        self.assertLess(abs(r['ppm'] - true), .3); self.assertLess(r['ppm_unc'], 1); self.assertEqual(r['verdict'], 'fine')

    def test_sensor_with_missed_turns_and_loud_drums(self):
        p, r = run('quartz', mark='sensor', missing=.3, drums=.4, hiss=.02)
        self.assertLess(abs(r['ppm'] - p.ppm(r['turns'])[0]), .5); self.assertEqual(r['verdict'], 'fine')

    def test_faint_crackle_with_missing_ticks(self):          # once followed motor rumble instead, 8000 ppm out
        p, r = run('quartz', seed=2, missing=.1); self.assertLess(abs(r['ppm'] - p.ppm(r['turns'])[0]), .3)

    def test_sensor_with_mains_hum(self):                      # 50 Hz is exactly 90 to a turn
        p, r = run('quartz', 400, mark='sensor', hum=.1, over=dict(off=60)); self.assertLess(abs(r['ppm'] - p.ppm(r['turns'])[0]), .7)

    def test_scratches_in_music_never_pass_as_fine(self):
        p, r = run('quartz', mark='scratch', music=.6, missing=.2, scratches=3)
        self.assertLess(abs(r['ppm'] - p.ppm(r['turns'])[0]), .5); self.assertNotEqual(r['verdict'], 'fine')

    def test_drifting_tables(self):
        p, r = run('belt'); self.assertEqual(r['verdict'], 'not steady enough')
        self.assertLess(abs(r['wander_deg'] / p.ppm(680)[1] - 1), .1)

    def test_a_beat_is_not_a_mark(self):
        _, r = run('quartz', 200, mark='sensor', missing=1, drums=.4); self.assertEqual(r['verdict'], 'record again')

    def test_lost_sound_is_noticed(self):
        _, r = run('quartz', 300, lost=(150, 512)); self.assertTrue(any('jumps' in w for w in r['warnings']))

    def test_short_recording_gets_no_verdict(self):
        self.assertEqual(run('quartz', 120)[1]['verdict'], 'record longer')

    def test_nothing_there(self):
        with self.assertRaises(SystemExit): speed.find_marks(np.random.default_rng(0).normal(0, 1000, (44100 * 60, 2)).astype(np.int16), 44100)

    @unittest.skipUnless(shutil.which('node'), 'node')
    def test_sign_matches_engine(self):
        p, r = run('quartz', 300, over=dict(off=400))
        js = f"const G=require('{os.path.dirname(HERE)}/engine.js');console.log(G.plan({{ppm:{r['ppm']}}}).period*44100)"
        self.assertAlmostEqual(float(subprocess.check_output(['node', '-e', js])), r['period_samples'], delta=.05)

    def test_days_and_curve(self):
        warm = dict(off=0, warm=300, tau=400, walk=1)
        rs = [run('servo', seed=s, over=warm)[1] for s in (1, 2, 3)]
        self.assertGreater(min(r['wander_deg'] for r in rs), 5)
        self.assertLess(max(speed.curve(rs)['leftover_deg']), 1.5)
        q = [run('quartz', seed=s, over=dict(off=o))[1] for s, o in ((1, 30), (2, 33), (3, 28))]
        c = speed.compare(q); self.assertAlmostEqual(c['spread'], 5, delta=1.5); self.assertLess(c['worst_deg'], 1.5)


class LiveLock(unittest.TestCase):
    def test_every_table(self):
        for kind in S.KINDS:
            turn, every, v, free = lock_run(kind); print(f'  lock, {kind}: {free:.1f} -> {turn:.2f} degrees'); self.assertLess(turn, .7)

    def test_bad_pulses(self):
        self.assertLess(lock_run('belt', jitter=1e-3)[0], 1.5)
        self.assertLess(lock_run('belt', missing=.1, stray=40, latency=.3)[0], 1)
        self.assertLess(lock_run('belt', stray=10, stray_level=1.5)[0], 1.5)

    def test_resampling_is_clean(self):
        n = np.arange(200000.); q = 100 + np.arange(150000) * 1.0028
        for f in (3000, 8000):
            w = 2 * np.pi * f / 44100
            err = speed.resample(np.sin(w * n), q) - np.sin(w * q); self.assertLess(20 * np.log10(err.std() / .7071), -80)

    def test_plays_the_file(self):
        rate, P = 44100, 79380; p = S.Platter('quartz', 60, 1, off=2000); x = np.zeros(60 * rate, np.float32)
        for w in p.when(np.arange(1, 32)) * rate: x[int(w)] = .5
        side = np.sin(2 * np.pi * 440 * np.arange(20 * P) / rate).astype(np.float32); L = speed.Lock(side); L.arm()
        y = np.concatenate([L.process(x[i:i + 512]) for i in range(0, 50 * rate, 512)])
        self.assertAlmostEqual(np.abs(y[20 * rate:40 * rate]).max(), 1, delta=.01)
        self.assertLess(np.abs(np.diff(y)).max(), .07)      # no clicks (a 440 Hz sine moves .063 a sample)


class Spokes(unittest.TestCase):
    def photo(self, ppm, rpx=700, cx=0, tilt=0, noise=0, bow=0):
        g = np.random.default_rng(0); y, x = np.mgrid[:1500, :1500] - 750.; y = y / np.cos(np.radians(tilt))
        r = np.hypot(x, y) * 146 / rpx; a = np.degrees(np.arctan2(-x, -y)); f = a - 360e-6 * ppm * (146 - r) / .127
        d = np.abs((f + 15) % 30 - 15); s = np.clip((1.5 - d) * r * np.pi / 180 * rpx / 146 + .5, 0, 1) * ((r < 146) & (r > 59.64))
        lamp = np.exp(-(((a - 40 + 90) % 180 - 90) / bow) ** 2) if bow else 1
        return 20 + 180 * s * lamp + g.normal(0, noise, s.shape), (750 + cx, 750), rpx

    def test_reads_ppm(self):
        for kw, tol in ((dict(ppm=0), .1), (dict(ppm=40), .2), (dict(ppm=-900), .3), (dict(ppm=25, bow=30, noise=25), .7), (dict(ppm=25, cx=4, tilt=15, noise=20), 2)):
            r = speed.twist_from_polar(*speed.unwrap(*self.photo(**kw))); self.assertTrue(r['readable']); self.assertLess(abs(r['ppm'] - kw['ppm']), tol, kw)

    def test_noise_is_refused(self):
        self.assertFalse(speed.twist_from_polar(np.random.default_rng(0).normal(0, 1, (340, 1440)), np.linspace(145, 60, 340))['readable'])

    @unittest.skipUnless(shutil.which('node'), 'node')
    def test_through_the_engine(self):
        """The spoke cover, through engine.js, cut by a platter 35 ppm fast: read back +35, not -35."""
        im = speed.spoke_cover(512); js = """
        const G=require(process.argv[1]),d=require('fs').readFileSync(0),n=512,q=new Uint8Array(n*n*4);for(let i=0;i<n*n;i++)q.fill(d[i],4*i,4*i+3);
        const s=G.plan({}),m=G.tone({width:n,height:n,data:q}),o=new Float32Array(170*1440);let k=0;
        for(let t=0;t<680;t+=4)for(let c=0;c<1440;c++){const A=(t+c/1440)/(1+35e-6);o[k++]=G.at(m,s,s.rOut-A*s.pitch,A%1)}
        process.stdout.write(Buffer.from(o.buffer))"""
        b = subprocess.run(['node', '-e', js, os.path.dirname(HERE) + '/engine.js'], input=im.tobytes(), stdout=subprocess.PIPE, check=True).stdout
        r = speed.twist_from_polar(np.frombuffer(b, np.float32).reshape(170, 1440), 146 - .127 * np.arange(0, 680, 4))
        self.assertAlmostEqual(r['ppm'], 35, delta=.5)


if __name__ == '__main__': unittest.main()
