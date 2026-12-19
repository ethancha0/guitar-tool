"""Does the buzz model hear buzz, or just "something simulated was added"? Adds the high end of simulated strings that never touch a fret."""
import sys,re,numpy as np
h=int(sys.argv[1]);src=open('train_buzz.py').read();a=src.index('net=Net();opt=');sys.argv=['x',str(h),'1','1'];exec(src[:a])
net=Net();net.load_state_dict(torch.load(f'buzz2_h{h}_s1.pt'));net.eval()
def prob(c):
    with torch.no_grad():return F.softmax(net(torch.tensor(mel(np.stack(c)))),1).numpy()[:,1]
z=np.load('buzz/pairs_14.npz');r=np.random.default_rng(5);sel=[i for i in te if D['ps'][i] in('FS','PK','MU') and D['es'][i] not in('DN','HA')];sel=r.choice(sel,250,replace=False)
from scipy.signal import resample_poly
cl=[]
for i in range(len(z['x'])):
    f=min(3.5*z['f0'][i],900);cl.append(None)
def bankx():
    f=lambda i:sosfilt(butter(2,min(3.5*z['f0'][i],900),'high',fs=44100,output='sos'),z['x'][i].astype(np.float32))
    ix=r.choice(len(z['x']),120,replace=False);return [np.stack([f(i) for i in ix]),z['f0'][ix],np.zeros(len(ix))]
CB=bankx()
for db in(-24,-18,-12,-8):
    p=prob([clip(add(X[i].copy(),on[i],CB,r,db),on[i]) for i in sel]);q=prob([clip(add(X[i].copy(),on[i],teb,r,db),on[i]) for i in sel])
    print(f'bass {h}, {db} dB: rattle called buzz {(q>.8).mean():.3f} | simulated string that does NOT rattle called buzz {(p>.8).mean():.3f}')
