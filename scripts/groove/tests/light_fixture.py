"""python3 scripts/groove/tests/light_fixture.py: writes light.fixture.json, optics.py's answers for light.test.js. Rerun after changing the physics."""
import json, os, sys
import numpy as np
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(here))
import optics as o
R = [60, 75, 100, 125, 146]; L = [.03, .15, .3, .5, .75, 1]
TURNS = dict(torch=[0, .06, .125, .2, .25, .37, .5, .8], desk=[0, .005, .012, .02, .03, .05, .25, .47, .49, .5, .985], window=[0, .1, .25, .4, .5])
LIGHTS = dict(torch='phone-far', desk='lamp', window='area'); PHASE = 2000; out = []
def pdf(kind):
    if kind == 'constant': return np.cos((np.arange(PHASE) + .5) / PHASE * np.pi), np.full(PHASE, 1 / PHASE)
    x = np.linspace(-4, 4, PHASE); w = np.exp(-x * x / 2); return np.clip(np.tanh(x / 2.5 * 1.2) / np.tanh(1.2 * 1.95), -1, 1), w / w.sum()
for light in LIGHTS:
    for mode in ('lateral', 'vertical'):
        for env in ('constant', 'noise'):
            for rough, vel, mat in ((.4, 10, 'black'), (.8, 5, 'red'), (.8, 10, 'clear')):
                li = o.LIGHT[LIGHTS[light]]; lamps = o.lamp_points(li); n = o.MATERIAL[mat]['n']; c = dict(o.CUT, mode=mode, rough=rough); v, w = pdf(env)
                if light == 'window': v, w = v[::20], w[::20] / w[::20].sum()
                E = float(o.flat_response(np.zeros((1, 3), np.float32), li['cam'], lamps, .01, 1.5)[1][0]); rr, tt = [a.ravel() for a in np.meshgrid(R, TURNS[light], indexing='ij')]; a = tt * o.TAU
                vals = [o.response(-np.sin(a) * rr, np.cos(a) * rr, v * vel * 10 * g, li['cam'], lamps, c, n) @ w / (.8 * E / np.pi) for g in L]
                out.append(dict(options=dict(light=light, mode=mode, envelope=env, roughDeg=rough, velocity=vel, material=mat), values=[[float(f'{x:.4g}') for x in row] for row in np.array(vals)]))
json.dump(dict(radii=R, levels=L, turns=TURNS, cases=out), open(os.path.join(here, 'light.fixture.json'), 'w'), separators=(',', ':'))
