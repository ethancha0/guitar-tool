# The coach knows what it asked for, so the real question is "was that one a slap?", at a level where false alarms are rare.
import numpy as np
from sklearn.metrics import roc_auc_score
C=['FS','MU','PK','ST','SP','DN','HA']
for nm,f in [('lines, bass unheard','lines_h1_s1.npz'),*[(f'single notes, bass {h} unheard',f'out_h{h}_s1.npz') for h in(1,2,3)]]:
    g=np.load(f);P,y=g['P'],g['y'];print(nm)
    for lab,ks in [('slap or pop',[3,4]),('dead note',[5]),('muted',[1]),('harmonic',[6]),('pick',[2])]:
        t=np.isin(y,ks);p=P[:,ks].sum(1); print('  %-12s AUC %.3f  at 0.5: found %.2f false %.3f | at 0.8: found %.2f false %.3f'%(lab,roc_auc_score(t,p),(p[t]>.5).mean(),(p[~t]>.5).mean(),(p[t]>.8).mean(),(p[~t]>.8).mean()))
