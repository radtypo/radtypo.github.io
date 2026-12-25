from ev import *;import time
mid,low=(66,13),(43,7)
def F(bands=(mid,low),w=(.75,.25),s=1,fps=2,kind='g',lo=28):
    c={}
    def f(cond,i):
        if (cond,i) not in c: c[cond,i]=unit(pool(fold(semi(cond,i,kind),lo,bands),fps),w,s)
        return c[cond,i]
    return f
if __name__=='__main__':
    t=time.time();conds=('C','M','H')
    f=F();b,o=table(f,conds);print(time.time()-t);report(b,o,None,'base rot0');report(b,o,lambda s:s[0]-s[1],'base margin')
    b,o=table(f,conds,range(-6,6));import pickle;pickle.dump((b.songs,b.rots,o),open('../lab/base12.pkl','wb'))
    for n,rs in (('r1',(-1,0,1)),('r3',range(-3,4)),('r6',range(-6,6))):
        k=[b.rots.index(r) for r in rs];bb=type('B',(),dict(songs=b.songs,rots=[b.rots[x] for x in k]));oo={q:T[k] for q,T in o.items()}
        report(bb,oo,None,n);report(bb,oo,lambda s:s[0]-s[1],n+' margin')
    print(time.time()-t)
