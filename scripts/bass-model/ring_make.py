"""Phrases from real single notes, with some notes left ringing on purpose at a known level.
Truth: for every note, which earlier notes are still sounding under it and how loud (dB against it);
for every rest, how loud the leftover note is against its own level before it should have stopped."""
import numpy as np,json,os
from feat import SR
D=np.load('notes.npz');X=D['x'];on=D['on'];ok=np.isin(D['ps'],['FS','PK'])&(D['es']=='NO')
OPEN=[28,33,38,43];import sys;rng=np.random.default_rng(int(sys.argv[1]) if len(sys.argv)>1 else 7);os.makedirs('ring',exist_ok=True);out=[]
# Full-length notes: the prepared ones are cut at 1.1 s, so read the originals.
import soundfile as sf; from scipy.signal import resample_poly
cache={}
def note(i):
    if i not in cache:
        x,sr=sf.read('single-notes/data/'+str(D['f'][i]),dtype='float32');x=x.mean(1) if x.ndim>1 else x;x=resample_poly(x,1,2).astype(np.float32)
        hop=64;e=np.sqrt(np.add.reduceat(x*x,np.arange(0,len(x),hop))/hop);a=int(np.argmax(e>.1*e[:SR*2//hop].max()))*hop;cache[i]=x[max(0,a-40):]/(np.abs(x).max()+1e-9)
    return cache[i]
# Bass 3's files for pickup setting 1 are a fret out on the upper three strings, open ones differ again (pitch_check.py).
def true_midi(b,eq,st,fr): return OPEN[st-1]+fr+(0 if b<3 or eq!=1 or st==1 or (st==3 and fr==0) else {2:-2,4:2}[st] if fr==0 else -1)
def rms(v): return float(np.sqrt(np.mean(v**2)+1e-14))
k=0
for bass in (1,2,3):
  for eq in (1,2,3):
    pool={(int(D['st'][i]),int(D['fr'][i])):i for i in np.where(ok&(D['bass']==bass)&(D['eq']==eq))[0]}
    for mode in ('clean','clean','ring','ring','ring'):
        gap=float(rng.choice([.25,.33,.43,.6]));n=24;T=1.0;y=np.zeros(int((n*gap*1.6+4)*SR),np.float32);notes=[];tr=[]
        st=int(rng.integers(1,5))
        for j in range(n):
            st=int(np.clip(st+rng.choice([-1,0,1,1,-1,2,-2]),1,4));fr=int(rng.integers(0,8));i=pool.get((st,fr))
            if i is None: continue
            rest=rng.random()<.2; L=gap*(1 if rng.random()<.8 else .5)
            notes.append(dict(on=T,len=L*.95,midi=true_midi(bass,eq,st,fr),string=st,i=i,amp=float(10**(-rng.uniform(0,6)/20))));T+=L+(gap if rest else 0)
        for a,q in enumerate(notes):
            v=note(q['i'])*q['amp'];end=q['len'];q['ring']=None
            nxt=next((b for b in notes[a+1:] if b['string']==q['string']),None)
            if mode=='ring' and rng.random()<.4:
                q['ring']=-float(rng.choice([0,6,12,18]));keep=min((nxt['on'] if nxt else 9e9)-q['on'],rng.uniform(.6,2.5)+end)
                g=np.ones(len(v),np.float32);s=int(end*SR);r=int(.03*SR);g[s:]=10**(q['ring']/20);g[s:s+r]=np.linspace(1,10**(q['ring']/20),len(g[s:s+r]));kk=int(keep*SR);g[kk:]=0;f=int(.02*SR);g[max(0,kk-f):kk]*=np.linspace(1,0,len(g[max(0,kk-f):kk]))
            else: g=np.ones(len(v),np.float32);s=int(end*SR);r=int(rng.uniform(.015,.05)*SR);g[s:s+r]=np.linspace(1,0,len(g[s:s+r]));g[s+r:]=0
            w=v*g;p=int(q['on']*SR);w=w[:len(y)-p];y[p:p+len(w)]+=w;tr.append((p,w))
        def seg(a,t0,t1):
            p,w=tr[a];u=np.zeros(int((t1-t0)*SR),np.float32);s=int(t0*SR)-p
            for z in (0,):
                lo=max(0,-s);hi=min(len(u),len(w)-s)
                if hi>lo:u[lo:hi]=w[lo+s:hi+s]
            return u
        for a,q in enumerate(notes):
            nx=notes[a+1]['on'] if a+1<len(notes) else T; t0=q['on']+.09;t1=min(q['on']+q['len'],t0+.25)
            me=rms(seg(a,t0,t1)); q['under']=[dict(k=b,db=round(20*np.log10(rms(seg(b,t0,t1))/me),1)) for b in range(max(0,a-6),a) if rms(seg(b,t0,t1))>me*.01]
            e=q['on']+q['len'];q['rest']=None
            q['restOld']=[]
            if nx-e>.3 and a+1<len(notes): q['restOld']=[dict(k=c,db=round(20*np.log10(rms(seg(c,e+.12,min(nx-.02,e+.4)))/rms(seg(a,e-.1,e))),1)) for c in range(max(0,a-6),a)]
            if nx-e>.3 and a+1<len(notes): q['rest']=round(20*np.log10(rms(seg(a,e+.12,min(nx-.02,e+.4)))/rms(seg(a,e-.1,e))),1)
        y=y/np.abs(y).max()*.5+rng.normal(0,.0004,len(y)).astype(np.float32);f=os.path.abspath(f'ring/{k}.f32');y.astype('<f4').tofile(f);k+=1
        out.append(dict(file=f,sr=SR,bass=bass,eq=eq,mode=mode,gap=gap,notes=[{z:q[z] for z in('on','len','midi','string','ring','under','rest','restOld')} for q in notes]))
json.dump(out,open('ring/ring.json','w'));print(k,'phrases',sum(len(o['notes']) for o in out),'notes; with something under them',sum(any(u['db']>-20 for u in q['under']) for o in out for q in o['notes']),'; rests',sum(q['rest'] is not None for o in out for q in o['notes']))
