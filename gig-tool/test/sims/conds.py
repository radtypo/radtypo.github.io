import sys,os,json,subprocess,hashlib,numpy as np
from scipy.signal import lfilter,fftconvolve,iirpeak,butter,sosfilt
S='/tmp/claude-0/s/531744531437/scratchpad/ear-names';G='/tmp/claude-0/s/531744531437/scratchpad/gig'
M=json.load(open(G+'/manifest.json'));SR=22050
def dec(f,af=None):
    r=subprocess.run(['ffmpeg','-v','error','-i',f]+(['-af',af] if af else [])+['-ac','1','-ar',str(SR),'-f','f32le','-'],capture_output=True);assert not r.returncode,r.stderr
    return np.frombuffer(r.stdout,'<f4').copy()
TXT=["thanks very much everyone, this next one is a new one","are you getting another pint, I will get them this time, no no I insist","I have not seen her in years, how is the new job going","turn it up a wee bit, can you hear the vocals from there, that is class","who is this band, they are from derry I think, my cousin plays the drums"]
_v={}
def voice(i):
    if i not in _v:
        p=f'{S}/lab/v{i}.wav'
        if not os.path.exists(p): subprocess.run(['espeak-ng','-v',['en-gb','en-gb+f3','en-us+m3','en-gb+f1','en-us'][i%5],'-s',str(140+8*i),'-w',p,TXT[i%5]],check=True)
        x=dec(p);_v[i]=x/np.sqrt((x**2).mean())
    return _v[i]
def degrade(x,R,heavy):
    x=x/np.sqrt((x**2).mean()+1e-12)
    if heavy:   # people talking right beside the phone
        n=0
        while n<0.25*len(x):
            v=voice(R.integers(5));a=R.integers(0,max(1,len(x)-len(v)));m=min(len(v),len(x)-a);x[a:a+m]+=v[:m]*R.uniform(.5,1.3);n+=len(v)
    rt=R.uniform(.3,.8) if not heavy else R.uniform(.7,1.6);n=int(rt*SR);ir=R.standard_normal(n)*np.exp(-6.9*np.arange(n)/n);ir=lfilter([.35],[1,-.65],ir);ir/=np.sqrt((ir**2).sum())
    wet=fftconvolve(x,ir)[:len(x)];x=x*1.0+wet*(R.uniform(.3,.7) if not heavy else R.uniform(.8,1.6))
    for f in ([R.uniform(50,120)] if not heavy else R.uniform(45,150,3)):  # bass-heavy room modes
        b,a=iirpeak(f,R.uniform(2,8),SR);x=x+lfilter(b,a,x)*(R.uniform(.5,1.5) if not heavy else R.uniform(1.5,4))
    x/=np.sqrt((x**2).mean());w=R.standard_normal(len(x));w=lfilter([.3],[1,-.7],w)-lfilter([.02],[1,-.98],w);w/=np.sqrt((w**2).mean())
    env=np.repeat(R.uniform(.3,1.7,len(x)//SR+2),SR)[:len(x)];x=x+w*env*10**(-(R.uniform(12,20) if not heavy else R.uniform(3,9))/20)
    x=np.tanh(x*(R.uniform(.5,1.2) if not heavy else R.uniform(1.2,3.5)))
    x=sosfilt(butter(2,[R.uniform(70,130) if not heavy else R.uniform(120,220),R.uniform(5000,9000) if not heavy else R.uniform(3000,5500)],'band',fs=SR,output='sos'),x)
    return (x/np.abs(x).max()*.8).astype('f')
def make(m,cond):
    p=G+'/'+m['file']
    if cond=='C': return dec(p),{}
    R=np.random.default_rng(int(hashlib.md5((m['file']+cond).encode()).hexdigest()[:8],16));heavy=cond[0]=='H'
    t=R.uniform(.93,1.07) if not heavy else R.uniform(.86,1.15)
    s=0. if not heavy else float(R.choice([0,0,-2,-1,1,2,.5,-.5]))
    r=2**(s/12);x=dec(p,f'aresample=44100,asetrate={round(44100*r)},aresample=44100,atempo={t/r:.5f}');return degrade(x,R,heavy),dict(tempo=t,shift=s)
def grams(x):
    from scipy.signal import resample_poly
    y=resample_poly(x,1,2).astype('f');N=4096;H=1103;w=(.5-.5*np.cos(2*np.pi*np.arange(N)/N)).astype('f')
    y=np.concatenate([np.zeros(N//2,'f'),y,np.zeros(N//2,'f')]);n=(len(y)-N)//H+1
    LO,HI,Q=28,100,5;out=np.empty((n,360),'f');rms=np.empty(n,'f');mid=LO+np.arange(360)/Q;f=lambda m:440*2**((m-69)/12)*N/11025
    W=np.zeros((360,2049),'f')
    for b,q in enumerate(mid):
        a,z,c=f(q-.1),f(q+.1),f(q)
        if z-a<1.5: i=int(c);W[b,i]=1-(c-i);W[b,i+1]=c-i
        else: k=np.arange(int(np.ceil(a)),int(z)+1);W[b,k]=1/len(k)
    for i in range(0,n,512):
        F=np.stack([y[k*H:k*H+N] for k in range(i,min(n,i+512))]);rms[i:i+len(F)]=np.sqrt((F**2).mean(1));out[i:i+len(F)]=np.abs(np.fft.rfft(F*w)).astype('f')@W.T
    return np.log(1e-6+out).astype('f2'),rms
_s=None
def bp(x):
    global _s
    import onnxruntime as o
    if _s is None: so=o.SessionOptions();so.intra_op_num_threads=1;_s=o.InferenceSession(S+'/bp/basic_pitch/saved_models/icassp_2022/nmp.onnx',so)
    L=43844;n=int(np.ceil(len(x)/44032));res=[]
    X=np.zeros((n,L,1),'f')
    for i in range(n): c=x[i*44032:i*44032+L];X[i,:len(c),0]=c
    for i in range(0,n,8): res.append(_s.run(None,{'serving_default_input_2:0':X[i:i+8]}))
    note,on,cont=[np.concatenate([r[k] for r in res]).reshape(n*172,-1) for k in range(3)]
    # pool to ~10 fps on the same grid as grams (hop 1103 @11025 = 8.617 bp frames)
    T=int(n*172/8.6172);e=np.round(np.arange(T+1)*8.6172).astype(int)
    P=lambda a,mx:np.stack([(a[e[t]:e[t+1]].max(0) if mx else a[e[t]:e[t+1]].mean(0)) for t in range(T)]).astype('f2')
    return P(note,0),P(on,1),P(cont,0)
if __name__=='__main__':
    kind,cond,part=sys.argv[1],sys.argv[2],int(sys.argv[3])
    for i,m in enumerate(M):
        if i%2!=part or (cond!='C' and m['kind'] in('mix','master')): continue
        o=f'{S}/lab/{cond}_{i}_{kind}.npz'
        if os.path.exists(o): continue
        x,meta=make(m,cond)
        if kind=='g': a,b=grams(x);np.savez(o,l=a,rms=b,**meta)
        else: a,b,c=bp(x);np.savez(o,note=a,on=b,cont=c,**meta)
