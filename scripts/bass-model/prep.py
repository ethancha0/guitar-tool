import glob,os,re,sys,numpy as np,soundfile as sf
from concurrent.futures import ProcessPoolExecutor
from scipy.signal import resample_poly
from feat import SR
R=os.path.expanduser('~/bass-coach-data/single-notes/data')
def one(f):
    m=re.match(r'BS_(\d)_EQ_(\d)_(?:PS_)?([A-Z]+)_(?:ES_)?([A-Z]+)(?:_[A-Z]+)?_(\d)_(\d+)\.wav',os.path.basename(f))
    if not m: return ('bad',f)
    x,sr=sf.read(f,dtype='float32'); x=x.mean(1) if x.ndim>1 else x
    x=resample_poly(x,1,2) if sr==44100 else resample_poly(x,SR,sr)
    x=x.astype(np.float32); hop=64; e=np.sqrt(np.add.reduceat(x*x,np.arange(0,len(x),hop))/hop); pk=e[:SR*2//hop].max()
    if pk<1e-4: return ('silent',f)
    on=int(np.argmax(e>.1*pk))*hop; s=max(0,on-SR//4); y=np.zeros(int(SR*1.1),np.float32); z=x[s:s+len(y)]; y[:len(z)]=z/ (abs(z).max()+1e-9)
    return (int(m[1]),int(m[2]),m[3],m[4],int(m[5]),int(m[6]),on-s,y,os.path.relpath(f,R))
if __name__=='__main__':
    F=sorted(glob.glob(R+'/**/*.wav',recursive=True))
    with ProcessPoolExecutor(6) as p: O=list(p.map(one,F,chunksize=40))
    bad=[o for o in O if o[0] in('bad','silent')]; O=[o for o in O if o[0] not in('bad','silent')]
    print(len(F),'files',len(bad),'skipped',[b for b in bad[:6]])
    np.savez('notes.npz',bass=[o[0] for o in O],eq=[o[1] for o in O],ps=[o[2] for o in O],es=[o[3] for o in O],st=[o[4] for o in O],fr=[o[5] for o in O],on=[o[6] for o in O],x=np.stack([o[7] for o in O]),f=[o[8] for o in O])
    import collections; print(collections.Counter((o[2],o[3]) for o in O)); print('onset ms',np.percentile([o[6]/SR*1000 for o in O],[5,50,95]))
