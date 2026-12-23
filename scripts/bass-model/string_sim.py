"""A bass string over real frets, solved step by step (finite differences), many at once.
The string runs from the fingertip, over the fret it is pressed against, to the bridge. The fret only pushes up:
press lightly, or far behind the fret, and the string lifts off and rattles. That is fret buzz. Higher frets can be hit too.
python string_sim.py <seed> <how many> -> buzz/sim_<seed>.npz"""
import numpy as np,sys,time
SR=44100
def simulate(p,secs=.45):
    """p: dict of arrays, one value per string. Returns pickup signal, and how often the string left its fret after the attack."""
    B=len(p['f0']);k=1/SR;L=p['L'];d=p['behind'];T=L+d;c=2*L*p['f0']
    # One grid for all: same number of points, each string its own spacing. Stable when c*k/h<1.
    N=int(np.floor((T/(c*k*1.03)).min()));N=min(N,420);h=T/N;x=np.arange(N+1)[None]*h[:,None]  # x=0 fingertip
    lam=(c*k/h)[:,None]**2;kap=p['stiff']*c*L/np.pi;mu=(kap*k/h**2)[:,None]**2
    s0=p['s0'][:,None]*k;s1=(p['s1']*k/h**2)[:,None]*2
    fi=np.clip(np.round(d/h).astype(int),2,N//4);r=np.arange(B)
    # At rest: a straight line down from the fret (height 0) to the pressed fingertip, and level to the bridge.
    rest=np.where(x<=(fi*h)[:,None],-p['press'][:,None]*(1-x/(fi*h)[:,None]),x*0+p['rise'][:,None]*(x-(fi*h)[:,None]))
    # Higher frets: how far below the resting string each one is.
    fr=[];
    for j in range(1,9):
        pos=d+L*(1-2**(-j/12));q=np.round(pos/h).astype(int);clear=p['action']*(L*(1-2**(-j/12)))/L+p['clear0'];fr.append((q,clear))
    xp=(d+L*p['pluck'])[:,None];amp=p['amp'][:,None];tri=np.where(x<xp,x/xp,(T[:,None]-x)/(T[:,None]-xp))
    w=np.maximum(2,(p['soft']/h)).astype(int)
    shape=tri.copy()
    for b in range(B):
        g=np.hanning(2*w[b]+3)[1:-1];shape[b,1:-1]=np.convolve(np.pad(tri[b],len(g)//2,mode='edge'),g/g.sum(),'valid')[1:-1]
    shape[:,0]=shape[:,-1]=0
    u=amp*shape;u*=np.clip(x/(fi*h)[:,None],0,1)**2;um=u.copy()
    # u is measured from rest. The string presses on its fret with this much pull (tension x angle).
    load=(p['press']/(fi*h)+p['rise'])*c**2      # per unit mass, at one grid point: /h
    pk=np.clip(np.round((T-L*p['pickup'])/h).astype(int),2,N-2)
    n=int(secs*SR);out=np.zeros((B,n),np.float32);off=np.zeros((B,n),bool)
    damp=np.where(x<(fi*h)[:,None]*.98,p['finger'][:,None]*k,0)[:,1:-1]  # the fingertip soaks up what gets past the fret
    K=p['hard'][:,None]
    for t in range(n):
        e=np.empty((B,N+3));e[:,1:-1]=u;e[:,0]=-u[:,1];e[:,-1]=-u[:,-2]
        lap=u[:,2:]-2*u[:,1:-1]+u[:,:-2];lam2=um[:,2:]-2*um[:,1:-1]+um[:,:-2]
        bi=e[:,4:]-4*e[:,3:-1]+6*e[:,2:-2]-4*e[:,1:-3]+e[:,:-4]
        S=s0+damp
        f=2*u[:,1:-1]-(1-S)*um[:,1:-1]+lam*lap-mu*bi+s1*(lap-lam2)/2
        un=np.zeros_like(u);un[:,1:-1]=f/(1+S)
        # The pressed fret: holds the string at 0 for as long as it still has a push left to give.
        v=un[r,fi];pull=load/h*k*k
        lifted=v-pull>0
        un[r,fi]=np.where(lifted,v-pull,0);off[:,t]=lifted
        for q,cl in fr:
            g=un[r,q]+cl;hit=g<0
            if hit.any(): un[r,q]=np.where(hit,-cl-g*.35,un[r,q])   # bounces, losing most of its energy
        out[:,t]=(un[r,pk]-um[r,pk])*SR/2;um=u;u=un
    return out,off
def draw(rng,B,kind):
    f0=440*2**((rng.integers(28,56,B)-69)/12);L=rng.uniform(.45,.80,B)
    # kind 0 clean, 1 light press or far behind the fret, 2 plucked too hard for the action
    press=np.where(kind==1,10**rng.uniform(-5.2,-3.7,B),rng.uniform(.0008,.0025,B));behind=np.where(kind==1,rng.uniform(.012,.04,B),rng.uniform(.006,.02,B))
    amp=np.where(kind==2,rng.uniform(.0012,.0034,B),rng.uniform(.0006,.0022,B));action=np.where(kind==2,rng.uniform(.0012,.003,B),rng.uniform(.004,.008,B))
    return dict(f0=f0,L=L,press=press,behind=behind,rise=np.where(kind==1,rng.uniform(0,.001,B),rng.uniform(.002,.006,B)),action=action,clear0=np.where(kind==2,rng.uniform(.0002,.0008,B),.0008),
      amp=amp,pluck=rng.uniform(.72,.9,B),soft=rng.uniform(.004,.02,B),pickup=rng.uniform(.06,.22,B),stiff=rng.uniform(.0005,.0025,B),s0=rng.uniform(.4,2.,B),s1=10**rng.uniform(-4.2,-3.2,B),finger=rng.uniform(200,1500,B),hard=np.ones(B))
def twin(p):
    """The same string and pluck, pressed firmly on a bass with plenty of room above the frets."""
    q={k:v.copy() for k,v in p.items()};q['press']=np.full_like(q['press'],.004);q['rise']=np.maximum(q['rise'],.004);q['action']=q['action']*0+.03;q['clear0']=q['clear0']*0+.02;return q
if __name__=='__main__':
    from scipy.signal import butter,sosfilt
    seed,secs=int(sys.argv[1]),float(sys.argv[2]);rng=np.random.default_rng(seed);R={k:[] for k in('x','rattle','kind','db','f0','level')};t0=time.time();hp=butter(2,1500,'high',fs=SR,output='sos')
    while time.time()-t0<secs:
        kind=rng.integers(1,3,40);p=draw(rng,40,kind);x,_=simulate(p);t,_=simulate(twin(p));ok=np.isfinite(x).all(1)&np.isfinite(t).all(1)
        x,t,kind,f0=x[ok],t[ok],kind[ok],p['f0'][ok];d=x-t;a,b=int(.03*SR),int(.25*SR)
        e=lambda v:(sosfilt(hp,v)[:,a:b]**2).mean(1)+1e-20
        db=10*np.log10(e(d)/((t[:,a:b]**2).mean(1)+1e-20)); lev=np.sqrt((t[:,:b]**2).mean(1))
        # Only what the frets added, above the lowest overtones (those just drift out of step).
        for i in range(len(d)): d[i]=sosfilt(butter(2,min(3.5*f0[i],900),'high',fs=SR,output='sos'),d[i])/lev[i]; t[i]/=lev[i]
        for k,v in zip(('x','rattle','kind','db','f0','level'),(t[:, ::1],d,kind,db,f0,lev)): R[k].append(v.astype(np.float16) if v.ndim>1 else v)
    np.savez(f'buzz/pairs_{seed}.npz',**{k:np.concatenate(v) for k,v in R.items()});k=np.concatenate(R['kind']);db=np.concatenate(R['db'])
    print(seed,len(k),'pairs; rattle against the note, dB, by cause:',{int(q):np.round(np.quantile(db[k==q],[.1,.25,.5,.75,.9])) .tolist() for q in(1,2)})
