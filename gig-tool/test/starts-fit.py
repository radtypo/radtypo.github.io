# Weights for ear/starts.js from simulated gigs. starts-fit.py DIR (written by test/starts-cues.mjs)
import json,glob,sys,numpy as np
from scipy.optimize import minimize
HAND=dict(body=3.5,first=1.5)      # the rest are fitted
def load(p):
    o=[]
    for f in sorted(glob.glob(p)):
        for r in json.load(open(f)):
            c=np.array(r['cues']); r['t']=c[:,0]; r['X']=c[:,1:]; r['keys']=r['keys'][1:]; del r['cues']; o.append(r)
    return o
def fit(S,hand=HAND,l2=1,free=None):
    K=S[0]['keys']; free=free or [k for k in K if k not in hand]; P=[];Q=[];O=[];st=[];n=0
    for r in S:
        d=np.abs(r['t']-r['m']); q=np.exp(-d)*(d<5)
        if q.sum()==0: continue
        P.append(r['X'][:,[K.index(k) for k in free]]); O.append(sum((r['X'][:,K.index(k)]*v for k,v in hand.items()),np.zeros(len(d)))); Q.append(q); st.append(n); n+=len(d)
    X=np.vstack(P);o=np.concatenate(O);q=np.concatenate(Q);st=np.array(st);seg=np.repeat(np.arange(len(st)),np.diff(np.r_[st,n]))
    def f(w):
        s=X@w+o; s-=np.maximum.reduceat(s,st)[seg]; p=np.exp(s); p/=np.add.reduceat(p,st)[seg]; g=p*q+1e-12; z=np.add.reduceat(g,st); return -np.log(z).sum()+l2*w@w,((p-g/z[seg])@X)+2*l2*w
    w=minimize(f,np.zeros(len(free)),jac=True,method='L-BFGS-B').x; return {**{k:float(v) for k,v in zip(free,w)},**hand}
def pick(r,w,near=3):
    s=r['X']@np.array([w.get(k,0) for k in r['keys']]); p=np.exp(s-s.max()); p/=p.sum(); j=int(np.argmax(p)); return r['t'][j],p[np.abs(r['t']-r['t'][j])<=near].sum()
def run(S,w): return np.array([pick(r,w)[0]-r['m'] for r in S])
ok=lambda e:np.abs(e)<=5
if __name__=='__main__':
    S=[r for r in load(sys.argv[1]+'/*.json') if 'false start' not in r['tags'] and r['band']=='sim']     # after a false start either answer is fair
    w=fit(S); print({k:round(v,2) for k,v in w.items()}); print(len(S),'songs; within 5 s: before',ok(np.array([r['start']-r['m'] for r in S])).sum(),'after',ok(run(S,w)).sum())
