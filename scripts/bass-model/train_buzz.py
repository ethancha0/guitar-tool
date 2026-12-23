"""python train_buzz.py <bass held out, 0=none> <seed> <seconds>: is this note buzzing? Real clean notes, half with a simulated rattle added
(string_sim.py). Tested on a bass, and on strings, it never heard. All buzz here is simulated: it proves nothing about a real one."""
import sys,time,json,glob,numpy as np,torch,torch.nn as nn,torch.nn.functional as F
from scipy.signal import butter,sosfilt
from feat import *; from lines_io import lines
from scipy.signal import resample_poly
hold,seed,SECS=int(sys.argv[1]),int(sys.argv[2]),float(sys.argv[3])
torch.manual_seed(seed);rng=np.random.default_rng(seed);torch.set_num_threads(2)
D=np.load('notes.npz');X=D['x'];on=D['on'];b=D['bass']
def bank(fs):
    R=[np.load(f) for f in fs];return [np.concatenate([r[k] for r in R]) for k in('rattle','f0','db')]
trb=bank(['buzz/pairs_11.npz','buzz/pairs_12.npz','buzz/pairs_13.npz']);teb=bank(['buzz/pairs_14.npz'])
def rattle(B,r,level=None):
    """A rattle at a set loudness against the note (energy above 1.5 kHz, dB)."""
    ok=np.where(B[2]>-24)[0];i=r.choice(ok);v=resample_poly(B[0][i].astype(np.float32),1,2)
    s=2**(r.uniform(-3,3)/12);v=np.interp(np.arange(int(len(v)/s))*s,np.arange(len(v)),v)
    return v,B[2][i]
hp=butter(2,1500,'high',fs=SR,output='sos')
def add(v,o,B,r,db):
    q,_=rattle(B,r);o=int(o);n=min(len(v)-o,len(q));a,c=int(.03*SR),int(.2*SR);e=lambda z:(z**2).mean()+1e-20
    want=e(v[o+a:o+c])*10**(db/10);g=np.sqrt(want/e(sosfilt(hp,q)[a:c]));out=v.copy();out[o:o+n]+=g*q[:n];return out
tr=np.where(b!=hold)[0];te=np.where(b==hold)[0]
def quiet(f):
    z=np.load(f);n=len(z['x']);ix=np.arange(0,n,2);x=np.stack([sosfilt(butter(2,min(3.5*z['f0'][i],900),'high',fs=44100,output='sos'),z['x'][i].astype(np.float32)) for i in ix]);return [x,z['f0'][ix],np.zeros(len(ix))]
trq=quiet('buzz/pairs_11.npz') # the same simulated strings when they don't touch a fret: must not be called buzz
def sample():
    i=rng.choice(tr);v=X[i].copy();o=on[i];k=rng.random()<.5
    if k: v=add(v,o,trb,rng,rng.uniform(-26,-6))
    elif rng.random()<.6: v=add(v,o,trq,rng,rng.uniform(-26,-6))
    elif rng.random()<.35: # harmless noises that must not be called buzz: hiss, a finger squeak, a click
        n=rng.normal(0,1,len(v))*np.exp(-np.abs(np.arange(len(v))-o-rng.uniform(-.02,.2)*SR)/(rng.uniform(.003,.05)*SR));v=v+n*np.abs(v).max()*10**(-rng.uniform(18,45)/20)
    if rng.random()<.5:
        t=int(o+rng.uniform(.1,.3)*SR);v[t:]*=np.exp(-np.arange(len(v)-t)/(.01*SR));j=rng.choice(tr);u=X[j][max(0,on[j]-60):];n=min(len(u),len(v)-t);v[t:t+n]+=u[:n]*rng.uniform(.4,1.2)
    a=rng.uniform(-.75,.75);v=v+a*np.concatenate([[0],v[:-1]]) if a>0 else np.convolve(v,[1,a],'same')
    v=v+rng.normal(0,10**(-rng.uniform(45,80)/20),len(v));return clip(v.astype(np.float32),o+rng.normal(0,.006)*SR),int(k)
class Net(nn.Module):
    def __init__(s,w=16):
        super().__init__();L=[];c=1
        for d in(w,w*2,w*2):L+=[nn.Conv2d(c,d,3,padding=1,bias=False),nn.BatchNorm2d(d),nn.ReLU(),nn.MaxPool2d(2)];c=d
        s.c=nn.Sequential(*L);s.d=nn.Dropout(.3);s.o=nn.Linear(c*(MEL//8),2)
    def forward(s,x):return s.o(s.d(s.c(x[:,None]).mean(3).flatten(1)))
net=Net();opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=2e-2);t0=time.time()
while (el:=time.time()-t0)<SECS:
    B=[sample() for _ in range(64)];m=mel(np.stack([q[0] for q in B]));kn=rng.normal(0,6,(len(m),6));q=np.linspace(0,5,MEL);i0=np.minimum(q.astype(int),4);w=(1-np.cos((q-i0)*np.pi))/2
    m=m+((kn[:,i0]*(1-w)+kn[:,i0+1]*w)/40).astype(np.float32)[:,:,None];m=np.maximum(m-m.max((1,2),keepdims=True)+1,-1)
    for g in opt.param_groups:g['lr']=2e-3*(1-el/SECS)+2e-5
    net.train();l=F.cross_entropy(net(torch.tensor(m)),torch.tensor([q[1] for q in B]));opt.zero_grad();l.backward();opt.step()
net.eval()
def prob(c):
    with torch.no_grad():return F.softmax(net(torch.tensor(mel(np.stack(c)))),1).numpy()[:,1]
def hf(v,o): # the app's present rule: share of energy above 1.8 kHz (two one-pole passes), 20-200 ms
    from scipy.signal import lfilter
    a=1/(1+2*np.pi*1800/SR);h=lfilter([a,-a],[1,-a],lfilter([a,-a],[1,-a],v));p,q=int(o+.02*SR),int(o+.2*SR);return (h[p:q]**2).sum()/((v[p:q]**2).sum()+1e-12)
r=np.random.default_rng(99);out=dict(hold=hold,seed=seed)
if len(te):
    sel=r.choice(te,500,replace=False);es,ps=D['es'][sel],D['ps'][sel];plain=np.isin(ps,['FS','PK','MU'])&~np.isin(es,['DN','HA'])
    clean=prob([clip(X[i],on[i]) for i in sel]);ref=np.median([hf(X[i],on[i]) for i,p in zip(sel,plain) if p])
    rule=np.array([hf(X[i],on[i]) for i in sel]);R=lambda h:(h>=.006)&(h>=3*ref)
    out['clean notes called buzz: model, rule']=[round(float((clean[plain]>.8).mean()),3),round(float(R(rule[plain]).mean()),3)];out['slap/pop/dead/harmonic called buzz']=round(float((clean[~plain]>.8).mean()),3)
    for db in(-24,-18,-12,-8):
        V=[add(X[i].copy(),on[i],teb,r,db) for i in sel[plain]];p=prob([clip(v,on[i]) for v,i in zip(V,sel[plain])]);out[f'buzz at {db} dB found: model, rule']=[round(float((p>.8).mean()),3),round(float(R(np.array([hf(v,on[i]) for v,i in zip(V,sel[plain])])).mean()),3)]
CL=[]
for name,x,sr,ev in lines():
    x=resample_poly(x,1,2).astype(np.float32)
    for e in ev:
        if e['ps'] in('FS','PK','MU') and e['es'] not in('DN','HA'):CL.append((name,clip(x,e['on']*SR)))
p=prob([c for _,c in CL]);nm=np.array([n for n,_ in CL]);out['real lines, notes called buzz']=round(float((p>.8).mean()),3);out['lines with a buzz pattern (3+ and 25%)']=[n for n in np.unique(nm) if (p[nm==n]>.8).sum()>=3 and (p[nm==n]>.8).mean()>=.25]
torch.save(net.state_dict(),f'buzz2_h{hold}_s{seed}.pt');print(json.dumps(out,indent=1))
