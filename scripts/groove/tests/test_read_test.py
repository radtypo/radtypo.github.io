"""python3 scripts/groove/tests/test_read_test.py            a few quick checks (about two minutes)
   python3 scripts/groove/tests/test_read_test.py --many 60   random discs and photos: how often is the reader right?   [--start N --out rows.jsonl]
   python3 scripts/groove/tests/test_read_test.py --wav test-mono.wav out.jpg   one photo simulated sample by sample from the real file
All SIMULATED with optics.py. The truth for each disc is worked out from the same formulas with no camera, no blur and no noise."""
import argparse, json, os, sys, time
for v in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS'): os.environ.setdefault(v, '1')
import cv2, numpy as np
import sim_test_disc as Z, read_test as R, optics as O
from concurrent.futures import ProcessPoolExecutor
PLAN = R.load_plan(); TRUTH_LIGHT = Z.light()


def truth(stereo, head, rough, angle, level, high, bend, hiss=True, **_):
    """best contrast on this disc with the torch where photo-sheet.md asks for it, and the verdict that follows"""
    if not hiss: return 0., 'stop', []
    r = np.array([141, 134, 126.6, 79.6, 72.4, 65.2]); out = []
    for wave, name, f in ((Z.PH, 'constant', 1), (Z.GS, 'noise', 1), (Z.PH, 'high', high)):
        for mode in ('lateral', 'vertical') if stereo and head == 'stereo' and name == 'constant' else ('lateral',):
            for k, lev in enumerate((2, 5, 10)):
                if name == 'high' and lev == 10: continue
                c = []
                for rad in (r[k], r[k + 3]):
                    a = np.radians(np.arange(0, 360, 15)); q = O.response(-np.sin(a) * rad, np.cos(a) * rad, np.outer([lev * 10 * level * f, 0], wave).reshape(2, -1)[0], TRUTH_LIGHT['cam'], O.lamp_points(TRUTH_LIGHT), dict(O.CUT, lpi=176.5, rough=rough, angle=angle, mode=mode), 1.5).mean(1)
                    z = O.response(-np.sin(a) * rad, np.cos(a) * rad, np.zeros(2), TRUTH_LIGHT['cam'], O.lamp_points(TRUTH_LIGHT), dict(O.CUT, lpi=176.5, rough=rough, angle=angle, mode=mode), 1.5).mean(1); c.append(((z - q) / (z + q)).mean())
                out.append((min(c), name if mode == 'lateral' else 'vertical', lev))
    c = max(out)[0]; return c, ('stop' if c < R.BOLD or bend > R.BEND_BOLD else 'bold' if c < R.FINE or bend > R.BEND_FINE else 'fine'), out


def case(i):
    """one random disc, one random photo of it"""
    g = np.random.default_rng(1000 + i); stereo = bool(i % 3 == 0); kind = i % 10
    disc = dict(stereo=stereo, head='mono' if stereo and g.random() < .25 else 'stereo', rough=float(np.exp(g.uniform(np.log(.3), np.log(4)))), angle=float(g.uniform(88.5, 91)), level=float(np.exp(g.normal(0, .15))), high=float(g.uniform(.6, 1)),
                ppm=float(g.normal(0, 60)), bend=float(g.choice([0, .5, 1.5, 4, 7, 11], p=[.3, .3, .15, .1, .08, .07])), hiss=kind != 9)
    ph = dict(li=Z.light(height=float(g.uniform(600, 750)), off=float(g.uniform(9, 15)), direction=float(g.uniform(0, 360)), cam=tuple(g.normal(0, 3, 2))), spin=float(g.uniform(0, 360)), tilt=tuple(g.normal(0, 1.5, 2)), blur=float(g.uniform(.6, 1.6)),
              ambient=float(np.exp(g.uniform(np.log(.01), np.log(.1)))), exposure=float(g.uniform(.7, 1.05)), grain=float(g.uniform(.004, .015)), curve=float(g.uniform(1, 1.3)), quality=int(g.integers(80, 96)), size=2000, seed=i); fault = None
    if kind == 8:       # a bad photo: the right answer is "can't tell", or else the true verdict
        fault = ['torch far from lens', 'desk lamp', 'blurred', 'burnt out', 'too small', 'crooked'][(i // 10) % 6]
        if fault == 'torch far from lens': ph['li'] = Z.light(off=60, direction=float(g.uniform(0, 360)))
        if fault == 'desk lamp': ph['li'] = dict(cam=(0, 0, 650), lamp=[(0, 700, 400, 25)])
        if fault == 'blurred': ph['blur'] = 7.
        if fault == 'burnt out': ph['exposure'] = 3.
        if fault == 'too small': ph['size'] = 1000
        if fault == 'crooked': ph['li'] = Z.light(cam=(60, 40)); ph['tilt'] = (8., -5.)
    return disc, ph, fault


def fold(bend):         # what is left of the simulated wander after the best straight line
    t = np.linspace(0, 1, 500); w = bend / 2 * np.sin(2 * np.pi * 1.1 * t + 1); c = np.polyfit(t, w, 1); return float(np.ptp(w - np.polyval(c, t))), float(c[0])


def one(i):
    disc, ph, fault = case(i); cv2.setNumThreads(1); left, slope = fold(disc['bend']); c, want, table = truth(**dict(disc, bend=left)); t = time.time()
    r = R.read(Z.photo(PLAN, **disc, **ph), PLAN, disc['stereo']); m = r.get('measured') or {}; n = r['next'] or {}; pick = None
    if n and table:     # how much of the best contrast do the recommended settings really give?
        k = 'vertical' if n['mode'] == 'vertical' else 'noise' if n['envelope'] == 'noise' else 'high' if n['lo'] == 3000 else 'constant'; pick = next(x[0] for x in table if x[1] == k and x[2] == n['velocity'])
    return dict(i=i, fault=fault, want=want, got=r['verdict'], contrast=round(float(c), 3), picked=None if pick is None else round(float(pick), 3), rough=round(disc['rough'], 2), hiss=disc['hiss'], stereo=disc['stereo'], head=disc['head'], bend=round(left, 2), bend_read=m.get('bend_deg'),
                ppm=round(disc['ppm'] + slope / .216, 1), ppm_read=m.get('ppm_error'), twist_err=None if m.get('twist_deg') is None else round(m['twist_deg'] - disc['ppm'] * .216 - slope, 2), across=m.get('smallest_across'), along=m.get('smallest_along'), cover=(m.get('cover') or {}).get('found'), next=r['next'], why=r['why'], seconds=round(time.time() - t))


def many(n, start, out, jobs):
    with ProcessPoolExecutor(jobs) as ex, open(out, 'a') if out else open(os.devnull, 'w') as f:
        rows = []
        for r in ex.map(one, range(start, start + n)): rows.append(r); f.write(json.dumps(r, default=float) + '\n'); f.flush(); print(r['i'], r['fault'] or '', 'want', r['want'], 'got', r['got'], 'C', r['contrast'], 'rough', r['rough'], 'bend', r['bend'], 'twist_err', r['twist_err'], '|', r['why'][-1][:110], flush=True)
    return rows


def summary(rows):
    names = ('fine', 'bold', 'stop', "can't tell")
    for title, s in (('good photos', [r for r in rows if not r['fault']]), ('  clear of a threshold', [r for r in rows if not r['fault'] and min(abs(r['contrast'] - R.BOLD) / R.BOLD, abs(r['contrast'] - R.FINE) / R.FINE) > .15 and min(abs(r['bend'] - 2.5), abs(r['bend'] - 8)) > .4]), ('  nothing on the disc', [r for r in rows if not r['fault'] and not r['hiss']]), ('bad photos', [r for r in rows if r['fault']])):
        if not s: continue
        print(f'{title}: {len(s)}; right {sum(r["got"] == r["want"] for r in s)}, can\'t tell {sum(r["got"] == names[3] for r in s)}, wrong {sum(r["got"] not in (r["want"], names[3]) for r in s)}')
        for w in names[:3]: print('   true', w, {g: sum(r['want'] == w and r['got'] == g for r in s) for g in names})
    e = np.abs([r['twist_err'] for r in rows if r['twist_err'] is not None and not r['fault']]); p = [r['picked'] / r['contrast'] for r in rows if r['picked'] and not r['fault']]
    if len(e): print(f'twist error, degrees: median {np.median(e):.2f}, 95% under {np.percentile(e, 95):.2f}, worst {e.max():.2f} (1 ppm = 0.216)')
    if p: print(f'settings: chosen setting gives {100 * np.median(p):.0f}% of the best contrast on the disc (median), worst {100 * min(p):.0f}%')


def quick():
    good = dict(spin=100., tilt=(1, -1)); ok = True
    def say(name, x, text): nonlocal ok; ok &= bool(x); print('ok  ' if x else 'FAIL', name, '-', text, flush=True)
    r = R.read(Z.photo(PLAN, ppm=80, **good), PLAN); say('clear disc', r['verdict'] == 'fine' and abs(r['next']['ppm'] - 80) < 3 and r['measured']['smallest_across'] <= 1, r['why'][-1]); say('tone curve rises', np.all(np.diff([y for _, y in r['next']['toneCurve']]) >= 0), str(r['next']['toneCurve']))
    r = R.read(Z.photo(PLAN, mirror=True, **good), PLAN); say('mirrored photo', r['measured']['layout']['mirror'], ' '.join(r['notes'])[:60])
    r = R.read(Z.photo(PLAN, hiss=False, **good), PLAN); say('nothing cut', r['verdict'] == 'stop', r['why'][0])
    r = R.read(Z.photo(PLAN, li=dict(cam=(0, 0, 650), lamp=[(0, 700, 400, 25)])), PLAN); say('desk lamp', r['verdict'] == "can't tell", r['why'][0])
    r = R.read(Z.photo(PLAN, rough=1.8, ppm=-150, stereo=True), PLAN, True); say('rough disc, stereo', r['next'] and r['next']['mode'] == 'vertical' and abs(r['next']['ppm'] + 150) < 3, r['why'][0])
    r = R.read(Z.photo(PLAN, rough=.8, stereo=True, head='mono'), PLAN, True); say('stereo file, mono head', r['next'] and r['next']['mode'] == 'lateral' and any('mono' in n for n in r['notes']), ' '.join(r['notes'])[:80])
    r = R.read(np.random.default_rng(0).integers(0, 255, (1500, 1500, 3), np.uint8), PLAN); say('not a record', r['verdict'] == "can't tell", r['why'][0])
    import speed      # speed.py twist must read the same photo
    im = Z.photo(PLAN, ppm=80, tilt=(0, 0)); c = im.shape[0] / 2; t = speed.twist_from_polar(*speed.unwrap(im[..., 1].astype(float), (c, c), .92 * c * 146 / 150), pitch=PLAN['pitch']); say('speed.py twist agrees', abs(t['ppm'] - 80) < 3, f"{t['ppm']:.1f} ppm for a true 80, readable {t['readable']}"); return ok


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('--many', type=int); p.add_argument('--start', type=int, default=0); p.add_argument('--out'); p.add_argument('--jobs', type=int, default=4); p.add_argument('--summary'); p.add_argument('--wav', nargs=2); p.add_argument('--ppm', type=float, default=0); a = p.parse_args()
    if a.summary: summary([json.loads(l) for l in open(a.summary)])
    elif a.wav: im = Z.exact(PLAN, a.wav[0], ppm=a.ppm, spin=20); cv2.imwrite(a.wav[1], im); r = R.read(im, PLAN, 'stereo' in os.path.basename(a.wav[0])); print(json.dumps({k: r[k] for k in ('verdict', 'why', 'next')}))
    elif a.many: summary(many(a.many, a.start, a.out, a.jobs))
    else: sys.exit(0 if quick() else 1)
