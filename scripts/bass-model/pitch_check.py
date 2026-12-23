import numpy as np,soundfile as sf
D=np.load('notes.npz')
ok=np.isin(D['ps'],['FS'])&(D['es']=='NO');O=[28,33,38,43]
import sys
for b,E in ((3,1),(3,2),(3,3)):
  for st in (1,2,3,4):
    r=[]
    for i in np.where(ok&(D['bass']==b)&(D['eq']==E)&(D['st']==st)&np.isin(D['fr'],[0,3,4,5,7,9]))[0]:
        x,sr=sf.read('single-notes/data/'+str(D['f'][i]),dtype='float32');x=x.mean(1) if x.ndim>1 else x
        a=int(np.argmax(np.abs(x)))+int(.1*sr);v=x[a:a+int(.8*sr)];n=1<<19;F=np.abs(np.fft.rfft(v*np.hanning(len(v)),n));f0=440*2**((O[st-1]+int(D['fr'][i])-69)/12)
        c=np.arange(-250,251,5);s=[sum(np.log(F[int(round(f0*2**(q/1200)*h*n/sr))]+1e-6) for h in(1,2,3,4,5)) for q in c];r.append((int(D['fr'][i]),int(c[int(np.argmax(s))])))
    print('bass',b,'eq',E,'string',st,'cents off by fret',r)
