from conds import *
def gig(seed,heavy):
    R=np.random.default_rng(seed);C=[m for m in M if m['kind'] in('demo','rehearsal','play along') or (m['kind'] in('mix','master') and R.random()<.25)]
    sg=sorted({m['song'] for m in M});sg=[sg[i] for i in R.permutation(len(sg))];sg=[s for s in sg if any(c['song']==s for c in C)][:11];un=set(sg[:4]);sg=[sg[i] for i in R.permutation(len(sg))]
    band=float(R.choice([0,0,0,-1,-2,1,2,.5,-.5]));parts=[R.standard_normal(int(SR*R.uniform(15,60)))*.05];t=len(parts[0])/SR;T=[]
    for s in sg:
        c=[m for m in C if m['song']==s];m=c[R.integers(len(c))];sh=band+(float(R.choice([-2,-1,1,2])) if R.random()<.1 else 0);te=R.uniform(.88,1.14);r=2**(sh/12)
        x=dec(G+'/'+m['file'],f'aresample=44100,asetrate={round(44100*r)},aresample=44100,atempo={te/r:.5f}');x=x/np.sqrt((x**2).mean())
        if R.random()<.15: x=x[int(len(x)*R.uniform(.1,.3)):]
        T.append(dict(slug=s,start=t,end=t+len(x)/SR,has_ref=s not in un,version=m['file'],shift=sh,tempo=te));parts.append(x);t+=len(x)/SR
        g=R.standard_normal(int(SR*R.uniform(1,30)));g*=np.repeat(R.uniform(.05,.7,len(g)//2000+1),2000)[:len(g)];parts.append(g.astype('f'));t+=len(g)/SR
    y=degrade(np.concatenate(parts).astype('f'),R,heavy);o=f'{G}/sim/s{seed}'
    subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(SR),'-ac','1','-i','-','-b:a','64k',o+'.m4a'],input=y.astype('<f4').tobytes(),check=True);json.dump(dict(songs=T),open(o+'.json','w'));print(seed,heavy,band,t/60,flush=True)
for s in map(int,sys.argv[1].split(',')): gig(s,s%3==0)
