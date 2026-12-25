from e4 import *
def runmean(f,h):
    n=len(f);c=np.concatenate([np.zeros((1,f.shape[1])),np.cumsum(f,0,dtype='f8')]);i=np.arange(n);a=np.maximum(0,i-h);z=np.minimum(n,i+h+1);return ((c[z]-c[a])/(z-a)[:,None]).astype('f4')
def F2(bands=(mid,low),w=(.75,.25),s=1,fps=2,kind='g',lo=28,cm=0.,h=60,power=1.,pre=None):
    c={}
    def f(cond,i):
        if (cond,i) not in c:
            x=pool(fold(semi(cond,i,kind)**power,lo,bands),fps);x=unit(x,np.ones(len(bands)),s)
            if cm: x=x-cm*runmean(x,h)
            c[cond,i]=unit(x,w,0)
        return c[cond,i]
    return f
B3=((58,8),(74,9),low);W3=(.4,.35,.25)
CF={'h30':(dict(cm=1.,h=30),{}),'h30b1.3':(dict(cm=1.,h=30),dict(bias=1.3)),'h60b1.3':(dict(cm=1.,h=60),dict(bias=1.3)),'h16':(dict(cm=1.,h=16),{}),'h60b1.0':(dict(cm=1.,h=60),dict(bias=1.)),'h30_3':(dict(cm=1.,h=30,bands=B3,w=W3),dict(bias=1.4)),'h60_3':(dict(cm=1.,h=60,bands=B3,w=W3),dict(bias=1.4)),'h30w6':(dict(cm=1.,h=30,w=(.6,.4)),dict(bias=1.4)),
'cm.5':(dict(cm=.5),{}),'cm1':(dict(cm=1.),{}),'cm.7h120':(dict(cm=.7,h=120),{}),'cm.7b1.3':(dict(cm=.7),dict(bias=1.3)),
'p2':(dict(power=2),{}),'p.5':(dict(power=.5),{}),
'bn':(dict(cm=1.,h=60,kind='bn',lo=21),{}),'bc':(dict(cm=1.,h=60,kind='bc',lo=21),{}),'bo':(dict(cm=1.,h=60,kind='bo',lo=21),{}),'bn.5':(dict(cm=1.,h=60,kind='bn',lo=21,power=.5),{}),'bc.5':(dict(cm=1.,h=60,kind='bc',lo=21,power=.5),{})}
def run2(n,ff,kw,conds=('C','M','H')):
    kw={'mode':'allmax',**kw};b,o=table(ff,conds,R,**kw);pickle.dump((b.songs,b.rots,o),open(f'../lab/r_{n}.pkl','wb'));report(b,o,n,('top','margin'))
if __name__=='__main__':
    for n in sys.argv[1].split(','):
        fk,kw=CF[n];run2(n,F2(**fk),kw,('C','H') if n[0]=='b' else ('C','M','H'))
