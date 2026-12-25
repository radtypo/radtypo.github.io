from e1 import *;import pickle
hi=(76,9);R=range(-3,4)
CF={
'base':({},{}),
'b1.3':({},dict(bias=1.3)),'b1.9':({},dict(bias=1.9)),'b2.2':({},dict(bias=2.2)),
'j20':({},dict(jump=20)),'j45':({},dict(jump=45)),
'w6':(dict(w=(.6,.4)),{}),'w9':(dict(w=(.9,.1)),{}),'w10':(dict(bands=(mid,),w=(1,)),{}),
's0':(dict(s=0),{}),'s2':(dict(s=2),{}),
'3band':(dict(bands=((58,8),(74,9),low),w=(.4,.35,.25)),{}),
'midlow':(dict(bands=((60,10),low)),{}),'midhi':(dict(bands=((71,12),low)),{}),
'fps4':(dict(fps=4,s=2),dict(jump=60)),
'c4':({},dict(clip=(-2.5,4.5))),'c2':({},dict(clip=(-2.5,2))),'cl4':({},dict(clip=(-4,3))),'cl15':({},dict(clip=(-1.5,3))),
}
def run(n,fk,kw,quiet=('top','margin')):
    kw={'mode':'allmax',**kw};b,o=table(F(**fk),('C','M','H'),R,**kw);pickle.dump((b.songs,b.rots,o),open(f'../lab/r_{n}.pkl','wb'));report(b,o,n,quiet)
if __name__=='__main__':
    for n in sys.argv[1].split(','): run(n,*CF[n])
