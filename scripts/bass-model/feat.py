"""Log-mel picture of a note's first 250 ms. Same maths is easy to redo in the browser."""
import numpy as np
SR=22050; WIN=512; HOP=128; MEL=40; PRE=.015; POST=.235
FR=int((PRE+POST)*SR/HOP)
def _fb():
    m=lambda f:2595*np.log10(1+f/700); inv=lambda x:700*(10**(x/2595)-1)
    p=inv(np.linspace(m(30),m(10000),MEL+2)); f=np.fft.rfftfreq(WIN*2,1/SR); fb=np.zeros((MEL,len(f)))
    for i in range(MEL):
        a,b,c=p[i:i+3]; fb[i]=np.clip(np.minimum((f-a)/(b-a),(c-f)/(c-b)),0,None)
        if fb[i].sum()==0: fb[i,np.argmin(abs(f-b))]=1
    return (fb/fb.sum(1,keepdims=True)).astype(np.float32)
FB=_fb(); W=np.hanning(WIN).astype(np.float32)
def clip(x,on):
    """Samples around an onset (index), zero padded."""
    a=int(on-PRE*SR)-WIN//2; n=FR*HOP+WIN; y=np.zeros(n,np.float32); s=max(0,a); e=min(len(x),a+n)
    if e>s: y[s-a:e-a]=x[s:e]
    return y
def mel(Y):
    """(batch, samples) -> (batch, MEL, FR), scaled so loudness doesn't matter."""
    Y=np.atleast_2d(Y); idx=np.arange(FR)[:,None]*HOP+np.arange(WIN); S=np.abs(np.fft.rfft(Y[:,idx]*W,WIN*2,axis=-1))**2
    L=10*np.log10(S@FB.T+1e-10); L-=L.max(axis=(1,2),keepdims=True); return (np.maximum(L,-80)/40+1).astype(np.float32).transpose(0,2,1)
