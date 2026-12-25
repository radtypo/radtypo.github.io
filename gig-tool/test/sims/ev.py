import json,os,sys,numpy as np
from conds import M,S
RATE=11025/1103;LAB=S+'/lab/'
songs=sorted({m['song'] for m in M});A=set(songs[::2]) # half A tuned, half B unseen
REL=[i for i,m in enumerate(M) if m['kind']=='release'];Qs=[i for i,m in enumerate(M) if m['kind'] in('demo','rehearsal','play along')]
def flatten(l,w=30):
    l=l.astype('f4');c=np.concatenate([np.zeros((len(l),1),'f8'),np.cumsum(l,1,dtype='f8')],1);n=l.shape[1];b=np.arange(n);a=np.maximum(0,b-w);z=np.minimum(n,b+w+1)
    return np.maximum(0,l-(c[:,z]-c[:,a])/(z-a)).astype('f4')
def tuning(r,S=5,lo=50,hi=275):
    t=(r[:,lo:hi]**2).sum(0).reshape(-1,S).sum(0);p=2*np.pi*np.arange(S)/S;return np.arctan2((t*np.sin(p)).sum(),(t*np.cos(p)).sum())/(2*np.pi)*S
def semis(r,tune,S=5):
    n=r.shape[1]//S;out=0
    for d,g in((-1,.5),(0,1),(1,.5)):
        p=np.arange(n)*S+tune+d;q=np.floor(p).astype(int);u=(p-q).astype('f4');ok=(q>=0)&(q+1<r.shape[1]);q=np.clip(q,0,r.shape[1]-2);out=out+g*ok*(r[:,q]*(1-u)+r[:,q+1]*u)
    return out
def pool(x,fps):
    per=RATE/fps;n=int(len(x)/per);e=np.floor(np.arange(n+1)*per).astype(int);c=np.concatenate([np.zeros((1,x.shape[1]),'f8'),np.cumsum(x,0,dtype='f8')]);return (c[e[1:]]-c[e[:-1]]).astype('f4')
def fold(x,lo,bands):  # x: frames x semitones; bands: (centre,width)
    midi=lo+np.arange(x.shape[1]);P=np.zeros((x.shape[1],12*len(bands)),'f4')
    for k,(c,w) in enumerate(bands): P[np.arange(len(midi)),12*k+midi%12]=np.exp(-((midi-c)/w)**2)
    return x@P
_c={}
def semi(cond,i,kind='g'):
    key=(cond,i,kind)
    p=f'{LAB}{cond}_{i}_{kind}.semi.npy'
    if key not in _c and os.path.exists(p): _c[key]=np.load(p).astype('f4')
    if key not in _c:
        z=np.load(f'{LAB}{cond}_{i}_{kind[0]}.npz')
        if kind=='g': r=flatten(z['l']);_c[key]=semis(r,tuning(r))
        elif kind=='bn': # bp notes, tuned through contour
            _c[key]=z['note'].astype('f4')
        elif kind=='bc':
            c=z['cont'].astype('f4');t=(c**2).sum(0).reshape(-1,3).sum(0);pp=2*np.pi*np.arange(3)/3;tu=np.arctan2((t*np.sin(pp)).sum(),(t*np.cos(pp)).sum())/(2*np.pi)*3;_c[key]=semis(c,tu,3)
        elif kind=='bo': _c[key]=z['on'].astype('f4')
        np.save(p,_c[key].astype('f2'))
    return _c[key]
def smooth(f,s):
    if not s: return f
    k=1-np.abs(np.arange(-s,s+1))/(s+1);p=np.pad(f,((s,s),(0,0)));return sum(g*p[j:j+len(f)] for j,g in enumerate(k)).astype('f4')
def unit(f,w,s):
    f=smooth(f,s).reshape(len(f),-1,12);f=f-f.mean(2,keepdims=True);f=f/np.sqrt((f**2).sum(2,keepdims=True)+1e-9)*np.sqrt(np.array(w,'f4'))[None,:,None];return f.reshape(len(f),-1).astype('f4')
def rot(f,r): return np.roll(f.reshape(len(f),-1,12),r,2).reshape(len(f),-1)
DEF=dict(bias=1.6,jump=30,stay=1.2,clip=(-2.5,3))
class Bank:
    """refs: list of (song, frames x D). all rots stacked"""
    def __init__(s,refs,rots=(0,)):
        s.st={};s.songs=[a for a,_ in refs];s.rots=list(rots);s.m=max(len(f) for _,f in refs);D=refs[0][1].shape[1]
        s.F=np.zeros((len(rots),len(refs),s.m,D),'f4');s.ok=np.zeros((len(refs),s.m),bool)
        for k,(_,f) in enumerate(refs):
            s.ok[k,:len(f)]=1
            for j,r in enumerate(rots): s.F[j,k,:len(f)]=rot(f,r)
def sims(q,b): return (q@b.F.reshape(-1,b.F.shape[3]).T).reshape(len(q),*b.F.shape[:3])
import ctypes
_l=ctypes.CDLL(S+'/py/dp.so');_l.walk.restype=ctypes.c_float
_p=lambda a:a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
import ctypes
_l=ctypes.CDLL(S+'/py/dp.so');_l.walk.restype=ctypes.c_float
_p=lambda a:a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
def score(q,b,own=None,**kw):
    o={**DEF,**kw};bg=np.array([a!=own for a in b.songs]);q=np.ascontiguousarray(q,'f4');f=ctypes.c_float;L=b.ok.sum(1);out=[]
    st=[]
    for j in range(len(b.rots)):
        kk=(own,j)
        if kk not in b.st: X=b.F[j][b.ok&bg[:,None]];b.st[kk]=(X.mean(0),np.cov(X.T).astype('f4'))
        m_,V=b.st[kk];st.append((q@m_,((q@V)*q).sum(1)))
    for j in range(len(b.rots)):
        mu,va=st[j]
        if o.get('mode')=='max0': z=b.rots.index(0);mu=np.maximum(mu,st[z][0])
        if o.get('mode')=='pool': mu=np.mean([x[0] for x in st],0);va=np.mean([x[1]+x[0]**2 for x in st],0)-mu**2
        if o.get('mode')=='shrink': va=.5*va+.5*np.median(va)
        if o.get('mode')=='allmax':
            j_=np.argmax([m+o['bias']*np.sqrt(np.maximum(1e-4,v)) for m,v in st],0);I=np.arange(len(q));mu=np.stack([m for m,_ in st])[j_,I];va=np.stack([v for _,v in st])[j_,I]
        if o.get('mode')=='allmaxsm':  # gig-wide key shift: one rot chosen for the whole recording
            j_=np.argmax([np.mean(m) for m,v in st]);mu=np.maximum(mu,st[j_][0]);va=np.maximum(va,st[j_][1])
        sd=np.sqrt(np.maximum(1e-4,va));t=(mu+o['bias']*sd).astype('f4');iv=(1/sd).astype('f4')
        out.append([_l.walk(_p(q),len(q),_p(b.F[j,k]),int(L[k]),q.shape[1],_p(t),_p(iv),f(o['clip'][0]),f(o['clip'][1]),f(o['jump']),f(o['stay'])) for k in range(len(L))])
    return np.array(out,'f4')
def dp(C,o):
    n,K,m=C.shape;W=m+2;s1=np.zeros((K,W),'f4');s2=np.zeros((K,W),'f4');best=np.zeros(K,'f4');top=np.zeros((K,1),'f4');jump,stay=o['jump'],o['stay'];t=np.empty((K,m),'f4')
    for i in range(n):
        s0=np.zeros((K,W),'f4');v=s0[:,2:]
        np.maximum(s1[:,1:-1],s1[:,:-2],out=v);np.maximum(v,s2[:,1:-1],out=v);np.subtract(s1[:,2:],stay,out=t);np.maximum(v,t,out=v);np.maximum(v,np.maximum(top-jump,0),out=v);v+=C[i];np.maximum(v,0,out=v)
        top=v.max(1,keepdims=True);np.maximum(best,top[:,0],out=best);s2,s1=s1,s0
    return best
def table(feat,conds,rots=(0,),queries=None,**kw):
    b=Bank([(M[i]['song'],feat('C',i)) for i in REL],rots);out={}
    for c in conds:
        for i in (queries or Qs+REL):
            if c=='C' and i in REL: continue
            out[c,i]=score(feat(c,i),b,M[i]['song'],**kw)
    return b,out
CONF=dict(top=lambda s:s[0],margin=lambda s:s[0]-s[1],m15=lambda s:s[0]-1.5*s[1],m2=lambda s:s[0]-2*s[1],ratio=lambda s:s[0]/(s[1]+15),lr=lambda s:(s[0]-s[1])/np.sqrt(s[1]+20),z=lambda s:(s[0]-s[1:].mean())/(s[1:].std()+8))
def report(b,out,name='',confs=None,rotcost=10,fa=1):
    r=np.array(b.rots)
    for cn in confs or ('margin','m15','lr'):
        conf=CONF[cn];E=[]
        for (c,i),T in out.items():
            s=(T-rotcost*(r!=0)[:,None]).max(0);so=M[i]['song'];k=b.songs.index(so);o=np.delete(s,k);h='AB'[so not in A];E.append((h,c,'s',conf(np.sort(o)[::-1])))
            if i not in REL: E.append((h,c,'k' if s[k]>o.max() else 'w',conf(np.sort(s)[::-1])))
        cs=sorted({e[1] for e in E});L=[]
        for tr,te in(('A','B'),('B','A')):
            thr=np.sort([e[3] for e in E if e[0]==tr and e[2] in 'sw'])[::-1][fa]
            g=lambda c:np.mean([e[2]=='k' and e[3]>thr for e in E if e[0]==te and e[1]==c and e[2] in 'kw'])
            L.append(f"{te}: "+' '.join(f'{c} {g(c):.2f}' for c in cs)+f" false {sum(e[3]>thr and e[0]==te and e[2]=='s' for e in E)}/{sum(e[0]==te and e[2]=='s' for e in E)} wrong {sum(e[3]>thr and e[0]==te and e[2]=='w' for e in E)}")
        t1=' '.join(f"{c} {np.mean([e[2]=='k' for e in E if e[1]==c and e[2] in 'kw']):.2f}" for c in cs)
        thr=np.sort([e[3] for e in E if e[2] in 'sw'])[::-1][3];al=np.mean([e[2]=='k' and e[3]>thr for e in E if e[2] in 'kw'])
        print(f'{name[:26]:26} {cn:6} top1 {t1} | thr from other half -> {L[0]} | {L[1]} | ALL@3 {al:.3f}',flush=True)
