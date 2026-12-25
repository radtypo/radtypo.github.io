# learn a pitch-shift-proof weighting: chroma of several octave bands -> Fourier over pitch class -> LDA per harmonic
from e5 import *
def walkpath(q,F,mu,isd,o):   # python DP with traceback (one pair)
    C=np.clip((q@F.T-mu[:,None])*isd[:,None],*o['clip']);n,m=C.shape;V=np.zeros((n+2,m+2),'f4');B=np.zeros((n,m),'i1');tj=np.zeros(n+2,int);top=np.zeros(n+2)
    for i in range(n):
        I=i+2;c=np.stack([V[I-1,1:-1],V[I-1,:-2],V[I-2,1:-1],V[I-1,2:]-o['stay'],np.full(m,top[I-1]-o['jump']),np.zeros(m)]);b=c.argmax(0);b[c.max(0)<=0]=5;v=np.maximum(0,c.max(0)+C[i]);V[I,2:]=v;B[i]=b;tj[I]=v.argmax();top[I]=v.max()
    i=int(top.argmax())-2;j=tj[i+2];P=[]
    while i>=0 and j>=0:
        P.append((i,j));b=B[i,j]
        if b==5 or V[i+2,j+2]<=0: break
        if b==4: j=tj[i+1];i-=1
        else: di,dj=((1,1),(1,2),(2,1),(1,0))[b];i-=di;j-=dj
    return np.array(P),top.max()
BANDS=((36,5),(45,6),(54,6),(63,6),(72,6),(81,6),(91,6))
_r={}
def raw(cond,i,bands=BANDS,s=1,fps=2,h=60):
    k=(cond,i)
    if k not in _r: x=unit(pool(fold(semi(cond,i),28,bands),fps),np.ones(len(bands)),s);_r[k]=x-runmean(x,h)
    return _r[k]
def pairs(songset):
    base=F2(cm=1.,h=30,bands=B3,w=W3);sg,rt,o=pickle.load(open('../lab/r_h30_3.pkl','rb'));Q=[];G_=[]
    for (c,i),T in o.items():
        so=M[i]['song'];k=sg.index(so)
        if so not in songset or T[:,k].max()<60: continue
        r=rt[T[:,k].argmax()];ref=[x for x in REL if M[x]['song']==so][0]
        if i==ref: continue
        q=base(c,i);f=rot(base('C',ref),r);P,_=walkpath(q,f,np.zeros(len(q)),np.full(len(q),1/.27),dict(DEF,bias=0));P=P[:600]
        Q.append(raw(c,i)[P[:,0]]);G_.append(rot(raw('C',ref),r)[P[:,1]])
    return Q,G_
def learn(songset,dims=None,reg=.03):
    Q,G_=pairs(songset);nb=Q[0].shape[1]//12;fq=lambda x:np.fft.rfft(x.reshape(len(x),nb,12),axis=2)
    W=[]
    n=sum(len(q)**.5 for q in Q)
    for k in range(1,7):
        T_=0;X_=0
        for q,g in zip(Q,G_):
            a,b=fq(q)[:,:,k],fq(g)[:,:,k];w=len(a)**-.5/n;T_=T_+w*.5*(a.T@a.conj()+b.T@b.conj());X_=X_+w*.5*(a.T@b.conj()+b.T@a.conj())
        T_=T_+reg*np.trace(T_).real/nb*np.eye(nb);Sw=T_-X_;L=np.linalg.cholesky(np.linalg.inv(Sw)).conj().T  # L Sw L^H = I
        ev_,U=np.linalg.eigh(L@X_@L.conj().T);ev_,U=ev_[::-1],U[:,::-1];g=np.sqrt(np.maximum(ev_,0)/(1+2*np.maximum(ev_,0)));A_=g[:,None]*(U.conj().T@L)
        W.append((A_,ev_))
    return W
def apply(x,W,dims):
    nb=x.shape[1]//12;X=np.fft.rfft(x.reshape(len(x),nb,12),axis=2);Y=np.zeros((len(x),dims,7),complex)
    for k,(A_,_) in enumerate(W): Y[:,:,k+1]=X[:,:,k+1]@A_[:dims].T
    y=np.fft.irfft(Y,12,axis=2).reshape(len(x),-1);return (y/np.sqrt((y**2).sum(1,keepdims=True)+1e-9)).astype('f4')
