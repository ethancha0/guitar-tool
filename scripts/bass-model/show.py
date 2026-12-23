import sys,numpy as np,glob
C=['FS','MU','PK','ST','SP','DN','HA'];np.set_printoptions(linewidth=150)
for pat in sys.argv[1:]:
    G=[np.load(f) for f in sorted(glob.glob(pat))];y=G[0]['y'];P=np.mean([g['P'] for g in G],0);q=P.argmax(1)
    print(pat,len(G),'models; accuracy %.3f'%(q==y).mean(),'class average %.3f'%np.mean([(q[y==k]==k).mean() for k in range(7) if (y==k).any()]));print('true\\said',C)
    for k in range(7):
        if (y==k).any(): print(C[k],np.bincount(q[y==k],minlength=7),(y==k).sum())
