#!/usr/bin/env python3
"""The two simpler methods the ear has to beat, on the same recordings.
  baselines.py cut GIG NAMES.txt OUT.json      cut by loudness; names typed by hand in set order, one a line ("?" = no reference)
  baselines.py harmony GIG OUT.json REF...     cut by loudness, then the closest reference by harmony over the first 75 s (never "not sure")
A reference's song is its file name up to the first "." or "__"."""
import sys, json, os, re, subprocess, numpy as np
SR = 11025
def load(f):
    return np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',f,'-ac','1','-ar',str(SR),'-f','f32le','-'],check=True,capture_output=True).stdout,np.float32)
def level(x):
    n=SR//2; m=len(x)//n; db=10*np.log10((x[:m*n].reshape(m,n)**2).mean(1)+1e-10); return np.convolve(np.pad(db,2,'edge'),np.ones(5)/5,'valid')
def cut(l,drop,gap,least=45):
    on=l>np.percentile(l,80)-drop; out=[]
    for i in np.flatnonzero(on):
        if out and i-out[-1][1]<=gap*2: out[-1][1]=i+1
        else: out.append([i,i+1])
    return [(a/2,b/2) for a,b in out if (b-a)/2>=least]
def harmony(x):
    n,h=4096,SR//2; m=max(1,(len(x)-n)//h); f=np.fft.rfftfreq(n,1/SR); ok=(f>80)&(f<2000); pc=np.round(12*np.log2(f[ok]/440)).astype(int)%12
    w=np.hanning(n); B=np.zeros((12,ok.sum())); B[pc,np.arange(ok.sum())]=1
    C=np.stack([B@np.sqrt(np.abs(np.fft.rfft(w*x[i*h:i*h+n],n))[ok]) for i in range(m)]) if len(x)>=n else np.zeros((1,12))
    C=C-C.mean(1,keepdims=True); return C/(np.linalg.norm(C,axis=1,keepdims=True)+1e-9)
def cost(q,r):
    """q aligned anywhere inside r, tempo free between half and double"""
    D=1-q@r.T; a=np.full(D.shape,1e9); a[0]=D[0]
    if len(q)>1: a[1,1:]=np.minimum(a[0,:-1]+D[1,1:],1e9)
    for i in range(1,len(q)):
        s=np.full((3,D.shape[1]),1e9); s[0,1:]=a[i-1,:-1]+D[i,1:]; s[1,2:]=a[i-1,:-2]+D[i,2:]
        if i>1: s[2,1:]=a[i-2,:-1]+D[i-1,1:]+D[i,1:]
        a[i]=s.min(0)
    return a[-1].min()/len(q)
def main():
    mode,gig=sys.argv[1:3]; x=load(gig); l=level(x)
    if mode=='cut':
        names=[s.strip() for s in open(sys.argv[3]) if s.strip()]; out=sys.argv[4]
        # whoever does it by hand would turn the knobs until the count looked right
        segs=min((cut(l,d,g) for d in (6,8,10,12,15,18,22,26) for g in (1,2,3,5,8)),key=lambda s:abs(len(s)-len(names)))
        songs=[dict(slug=None if i>=len(names) or names[i]=='?' else names[i],start=a,end=b) for i,(a,b) in enumerate(segs)]
    else:
        out=sys.argv[3]; refs=[(re.split(r'\.|__',os.path.basename(r))[0],harmony(load(r))) for r in sys.argv[4:]]; songs=[]
        for a,b in cut(l,12,3):
            q=harmony(x[int(a*SR):int(min(b,a+75)*SR)]); songs.append(dict(slug=min(refs,key=lambda r:cost(q,r[1]))[0],start=a,end=b))
    json.dump({'songs':songs},open(out,'w'))
if __name__=='__main__': main()
