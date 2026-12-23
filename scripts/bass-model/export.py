"""python export.py <net.pt | random> <out.json> [fixture.json]: writes the model the browser reads."""
import sys,json,base64,numpy as np,torch
from feat import *
b=lambda t:base64.b64encode(np.ascontiguousarray(t,dtype='<f4').tobytes()).decode()
if sys.argv[1]=='random':
    torch.manual_seed(3); w=3; ch=[1,w,w*2,w*2]; S={}
    for i in range(3):
        S[f'c.{4*i}.weight']=torch.randn(ch[i+1],ch[i],3,3)*.4; S[f'c.{4*i+1}.weight']=torch.ones(ch[i+1]);S[f'c.{4*i+1}.bias']=torch.randn(ch[i+1])*.1;S[f'c.{4*i+1}.running_mean']=torch.zeros(ch[i+1]);S[f'c.{4*i+1}.running_var']=torch.ones(ch[i+1])
    S['o.weight']=torch.randn(7,w*2*5)*.3;S['o.bias']=torch.randn(7)*.1
else: S=torch.load(sys.argv[1])
cv=[]
for i in range(3):
    g=S[f'c.{4*i+1}.weight']/torch.sqrt(S[f'c.{4*i+1}.running_var']+1e-5); W=S[f'c.{4*i}.weight']*g[:,None,None,None]; B=S[f'c.{4*i+1}.bias']-S[f'c.{4*i+1}.running_mean']*g; cv.append((W,B))
json.dump(dict(classes=["finger","muted","pick","slap","pop","dead","harmonic"],convs=[dict(to=W.shape[0],weight=b(W),bias=b(B)) for W,B in cv],out=b(S['o.weight']),outBias=b(S['o.bias'])),open(sys.argv[2],'w'))
def run(v,on):
    x=torch.tensor(mel(clip(v,on)))[:,None]
    for W,B in cv: x=torch.nn.functional.max_pool2d(torch.relu(torch.nn.functional.conv2d(x,W,B,padding=1)),2)
    return torch.softmax(x.mean(3).flatten(1)@S['o.weight'].T+S['o.bias'],1)[0].numpy()
if len(sys.argv)>3:
    # A made-up plucked string, written the same way in the test, so no recording is needed.
    t=np.arange(SR)/SR; v=np.zeros(SR,np.float32); o=int(.3*SR); u=t[:SR-o]
    v[o:]=np.exp(-u*3)*sum(np.sin(2*np.pi*55*h*u)/h for h in range(1,13))*.3
    json.dump([round(float(q),5) for q in run(v,o)],open(sys.argv[3],'w'))
