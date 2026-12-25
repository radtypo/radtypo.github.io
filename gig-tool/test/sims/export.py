from e7 import *
def kern(W,dims=2):
    K=np.zeros((dims,7,12))
    for b in range(7):
        x=np.zeros((1,84));x[0,b*12]=1;X=np.fft.rfft(x.reshape(1,7,12),axis=2);Y=np.zeros((1,dims,7),complex)
        for k,(A_,_) in enumerate(W): Y[:,:,k+1]=X[:,:,k+1]@A_[:dims].T
        K[:,b]=np.fft.irfft(Y,12,axis=2)[0]
    return K/np.abs(K).max()
out={n:np.round(kern(W)*1000).astype(int).tolist() for n,W in dict(all=learn(set(songs)),A=WA,B=WB).items()}
json.dump(out,open('../lab/kern.json','w'));print(np.array(out['all']))
i=Qs[4];np.save('../lab/chk.npy',apply(raw('C',i),learn(set(songs)),2));print(i,M[i]['file'])
b0,b1,o=pickle.load(open('../lab/r_lda2_b1.4.pkl','rb'));r=np.array(b1)
for rc in(10,20,30):
  E=[];st=[]
  for (c,i),T in o.items():
    s=(T-rc*(r!=0)[:,None]).max(0);k=b0.index(M[i]['song']);t=np.sort(np.delete(s,k))[::-1];st.append((t[0]-1.5*t[1],t[0]))
    if i not in REL:E.append((s[k]-1.5*t[0],s[k],c))
  print(rc,'strangers m15',np.sort([x[0] for x in st])[::-1][:12].round(),'raw',np.sort([x[1] for x in st])[::-1][:8].round())
  for th in(10,15,20,25,30,40): print(th,'kept',{c:round(np.mean([e[0]>th for e in E if e[2]==c]),2) for c in 'CMH'},'false',sum(x[0]>th for x in st),'/',len(st))
