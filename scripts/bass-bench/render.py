"""Makes bass recordings whose notes are known, to score the note detector with.

Usage: python3 render.py <output dir>   (slow: a few minutes, ~250 files)
Needs fluidsynth, mido, numpy, scipy and soundfile, and a General MIDI
soundfont at $SOUNDFONT (default ~/.local/share/soundfonts/MuseScore_General.sf2).
"""
import mido, subprocess, json, sys, os, random, numpy as np, soundfile as sf
from scipy.signal import butter, lfilter
OUT=sys.argv[1]; SF=os.path.expanduser(os.environ.get('SOUNDFONT','~/.local/share/soundfonts/MuseScore_General.sf2')); os.makedirs(OUT,exist_ok=True); SR=48000
random.seed(4); rng=np.random.default_rng(4)
def seq(kind):
    n=[];t=1.0
    scale=[28,30,31,33,35,36,38,40,41,43,45,47,48,50,52,55]
    if kind=='quarters_legato':
        for m in scale+scale[::-1]: n.append((t,.74,m,95)); t+=.75
    elif kind=='eighths':
        for m in (scale+scale[::-1])*2: n.append((t,.22,m,random.randint(75,110))); t+=.25
    elif kind=='eighths_same':
        for m in [28]*8+[33]*8+[38]*8+[43]*8+[31]*8: n.append((t,.24,m,random.randint(75,110))); t+=.25
    elif kind=='sixteenths':
        for m in [28,28,31,33,33,35,36,38,40,38,36,35,33,31,30,28]*3: n.append((t,.14,m,95)); t+=.15
    elif kind=='chromatic_low':
        for m in list(range(28,41))+list(range(40,27,-1)): n.append((t,.49,m,95)); t+=.5
    elif kind=='staccato':
        for m in scale+scale[::-1]: n.append((t,.2,m,95)); t+=.6
    elif kind=='long':
        for m in [28,33,38,43,31,36,41,46]: n.append((t,2.9,m,95)); t+=3
    elif kind=='dynamics':
        for i,m in enumerate(scale+scale[::-1]): n.append((t,.45,m,[50,110,70,100][i%4])); t+=.5
    elif kind=='ringing':   # each note held 1.2s under the next ones
        for m in [28,35,40,33,40,45,38,45,50,31,38,43]*2: n.append((t,1.2,m,95)); t+=.6
    elif kind=='reference': # setup: each string open, 3 and 5, let ring
        for m in [28,31,33,33,36,38,38,41,43,43,46,48]: n.append((t,1.9,m,95)); t+=2
    return n,t+2
kinds=['quarters_legato','eighths','eighths_same','sixteenths','chromatic_low','staccato','long','dynamics','ringing','reference']
progs={'finger':33,'pick':34,'fretless':35,'slap1':36,'slap2':37,'upright':32}
idx=[]
for pn,p in progs.items():
  for k in kinds:
    notes,end=seq(k); mid=mido.MidiFile(ticks_per_beat=1000); tr=mido.MidiTrack(); mid.tracks.append(tr)
    tr.append(mido.MetaMessage('set_tempo',tempo=1000000)); tr.append(mido.Message('program_change',program=p))
    ev=[]
    for t,l,m,v in notes: ev+= [(round(t*1000),1,mido.Message('note_on',note=m,velocity=v)),(round((t+l)*1000),0,mido.Message('note_off',note=m))]
    ev.sort(key=lambda e:(e[0],e[1])); last=0
    for t,_,msg in ev: tr.append(msg.copy(time=t-last)); last=t
    tr.append(mido.MetaMessage('end_of_track',time=1500))
    b=f'{OUT}/{pn}-{k}'; mid.save(b+'.mid')
    subprocess.run(['fluidsynth','-ni','-q','-R','0','-C','0','-r',str(SR),'-g','1.0','-F',b+'.wav',SF,b+'.mid'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    x,_=sf.read(b+'.wav'); x=x.mean(axis=1); x=x/np.abs(x).max()
    tt=np.arange(len(x))/SR
    for vn,g,hum,hp in [('hot',.6,.0005,0),('quiet',.08,.0005,0),('bridge',.3,.001,90),('touch',.4,.0005,0)]:
        y=x
        if hp: bb,aa=butter(1,hp/(SR/2),'high'); y=lfilter(bb,aa,x); y=y/np.abs(y).max()
        if vn=='touch':
            y=y.copy(); bb,aa=butter(2,[300/(SR/2),3000/(SR/2)],'band')
            for i,(t,l,m,v) in enumerate(notes):
                d=int(.008*SR); s0=int((t-rng.uniform(.025,.045))*SR); y[s0:s0+d]+=lfilter(bb,aa,rng.normal(0,1,d))*np.hanning(d)*.06
                if i%5==2: d=int(.05*SR); s0=int((t+l*.6)*SR); y[s0:s0+d]+=lfilter(bb,aa,rng.normal(0,1,d))*np.hanning(d)*.03
        y=y*g+hum*np.sin(2*np.pi*60*tt)+hum*.5*np.sin(2*np.pi*180*tt)+rng.normal(0,.0003,len(x))
        y.astype('<f4').tofile(f'{b}-{vn}.f32')
        idx.append(dict(prog=pn,kind=k,var=vn,file=f'{b}-{vn}.f32',notes=[dict(t=t,len=l,midi=m) for t,l,m,v in notes]))
    os.remove(b+'.wav'); os.remove(b+'.mid')

def fault(prog,name):
    b=[r for r in idx if r['prog']==prog and r['var']=='hot' and r['kind']==('ringing' if name=='ringing' else 'quarters_legato')][0]
    x=np.fromfile(b['file'],'<f4').copy(); lab=[]
    for i,n in enumerate(b['notes']):
        a=int(n['t']*SR); e=min(len(x),a+int(.7*SR)); bad=i%2==1; lab.append(bad)
        if not bad or name=='ringing': continue
        seg=x[a:e]; tt=np.arange(len(seg))/SR; f=440*2**((n['midi']-69)/12)
        if name=='buzz':   # string slaps the fret once a period: clipped tops + rattle bursts, dying with the note
            env=np.maximum.accumulate(np.abs(seg)[::-1])[::-1]; bb,aa=butter(2,[1500/(SR/2),7000/(SR/2)],'band')
            burst=np.maximum(0,np.sin(2*np.pi*f*tt))**6*lfilter(bb,aa,rng.normal(0,1,len(seg)))
            x[a:e]=np.clip(seg,-.6*env,.6*env)+burst*env*.45*np.exp(-tt/.35)
        if name=='dead': x[a:e]=seg*np.exp(-tt/.035)
    f=f'{OUT}/{prog}-fault-{name}.f32'; x.astype('<f4').tofile(f)
    idx.append(dict(prog=prog,kind='fault_'+name,var='hot',file=f,notes=b['notes'],bad=lab if name!='ringing' else [i>0 for i in range(len(lab))]))
for pr in ['finger','pick','fretless']:
    for nm in ['buzz','dead','ringing']: fault(pr,nm)
json.dump(idx,open(f'{OUT}/index.json','w'))
print(len(idx))
