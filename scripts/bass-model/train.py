"""python train.py <bass held out, 0=none> <seed>: trains on the other basses, scores the held out one and the bass lines."""
import sys,time,json,numpy as np,torch,torch.nn as nn,torch.nn.functional as F
from scipy.signal import lfilter
from feat import *; from lines_io import lines
from scipy.signal import resample_poly
hold,seed=int(sys.argv[1]),int(sys.argv[2]); SECS=float(sys.argv[3]) if len(sys.argv)>3 else 55
EQ=float(sys.argv[4]) if len(sys.argv)>4 else 12
import os; W0=int(os.environ.get('W','24')); V2=os.environ.get('V2')=='1'; TAG=os.environ.get('TAG','')
torch.manual_seed(seed);rng=np.random.default_rng(seed);torch.set_num_threads(2)
C=['FS','MU','PK','ST','SP','DN','HA']
lab=lambda ps,es:C.index(es if es in('DN','HA') else ps)
D=np.load('notes.npz'); y=np.array([lab(p,e) for p,e in zip(D['ps'],D['es'])]); X=D['x'];on=D['on'];b=D['bass']
tr=np.where(b!=hold)[0]; te=np.where(b==hold)[0]
byc=[tr[y[tr]==k] for k in range(len(C))]
def tilt(v):
    a=rng.uniform(-.75,.75); return v+a*np.concatenate([[0],v[:-1]]) if a>0 else np.convolve(v,[1,a],'same')
def sample():
    k=rng.integers(len(C)); i=rng.choice(byc[k]); v=X[i].copy(); o=on[i]
    if rng.random()<.6: # the note before still sounding, then stopped
        j=rng.choice(tr); g=X[j][-int(o+.02*SR):]*10**(-rng.uniform(5,40)/20); n=min(len(g),int(o+.02*SR)); g=g[:n]*np.linspace(1,0,n)**.5; v[:n]+=g*3
    if rng.random()<.6: # the next note arrives, or this one is stopped short
        t=int(o+rng.uniform(.1,.3)*SR); v[t:]*=np.exp(-np.arange(len(v)-t)/(.01*SR))
        if rng.random()<.7:
            j=rng.choice(tr); u=X[j][max(0,on[j]-60):]; n=min(len(u),len(v)-t); v[t:t+n]+=u[:n]*rng.uniform(.4,1.2)
    if rng.random()<.8: v=tilt(v)
    if rng.random()<.5: v=tilt(v)
    if V2 and rng.random()<.6: # other string lengths and tunings: play it up to two half steps faster or slower
        s=2**(rng.uniform(-2,2)/12); q=np.arange(int(len(v)/s))*s; v=np.interp(q,np.arange(len(v)),v); o=o/s
    if V2 and rng.random()<.3: v=np.tanh(v/np.abs(v).max()*rng.uniform(.5,2.5)) # a hot input or an amp
    v=v+rng.normal(0,10**(-rng.uniform(45,80)/20),len(v))
    return clip(v.astype(np.float32),o+rng.normal(0,.006)*SR),k
class Net(nn.Module):
    def __init__(s,w=W0):
        super().__init__(); L=[];c=1
        for d,p in((w,2),(w*2,2),(w*2,2)): L+=[nn.Conv2d(c,d,3,padding=1,bias=False),nn.BatchNorm2d(d),nn.ReLU(),nn.MaxPool2d(p)];c=d
        s.c=nn.Sequential(*L);s.d=nn.Dropout(.35);s.o=nn.Linear(c*(MEL//8),len(C))
    def forward(s,x): z=s.c(x[:,None]).mean(3).flatten(1); return s.o(s.d(z))
net=Net();opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=2e-2);t0=time.time();n=0
while (el:=time.time()-t0)<SECS:
    B=[sample() for _ in range(96)]; m=mel(np.stack([q[0] for q in B]))
    # Every bass, pickup and amp setting has its own tone: a random smooth EQ of up to about 12 dB.
    kn=rng.normal(0,EQ/2,(len(m),6)); q=np.linspace(0,5,MEL); i0=np.minimum(q.astype(int),4); w=(1-np.cos((q-i0)*np.pi))/2
    m=m+((kn[:,i0]*(1-w)+kn[:,i0+1]*w)/40).astype(np.float32)[:,:,None]; m=np.maximum(m-m.max((1,2),keepdims=True)+1,-1)
    f=rng.integers(0,MEL-5); m[:,f:f+rng.integers(0,5)]=0
    for g in opt.param_groups: g['lr']=2e-3*(1-el/SECS)+2e-5
    net.train();l=F.cross_entropy(net(torch.tensor(m)),torch.tensor([q[1] for q in B]),label_smoothing=.05);opt.zero_grad();l.backward();opt.step();n+=1
net.eval()
def prob(clips):
    with torch.no_grad(): return F.softmax(net(torch.tensor(mel(np.stack(clips)))),1).numpy()
out=dict(tag=TAG,hold=hold,seed=seed,steps=n,params=sum(p.numel() for p in net.parameters()))
np.set_printoptions(linewidth=150)
if len(te):
    P=prob([clip(X[i],on[i]) for i in te]); np.savez(f'out{TAG}_h{hold}_s{seed}.npz',P=P,y=y[te],eq=D['eq'][te],f=D['f'][te])
    out['unheard_bass']=round(float(np.mean([(P[y[te]==k].argmax(1)==k).mean() for k in range(len(C)) if (y[te]==k).any()])),3)
CL=[];Y=[];N=[]
for name,x,sr,ev in lines():
    x=resample_poly(x,1,2).astype(np.float32)
    for e in ev: CL.append(clip(x,e['on']*SR));Y.append(lab(e['ps'],e['es']));N.append(name)
P=prob(CL);Y=np.array(Y);np.savez(f'lines{TAG}_h{hold}_s{seed}.npz',P=P,y=Y,n=N)
out['lines']=round(float((P.argmax(1)==Y).mean()),3); sl=np.isin(Y,[3,4]);ps=P[:,3]+P[:,4]
out['lines_slap_found']=round(float((ps[sl]>.5).mean()),3);out['lines_slap_false']=round(float((ps[~sl]>.5).mean()),3)
torch.save(net.state_dict(),f'net{TAG}_h{hold}_s{seed}.pt');print(json.dumps(out))
