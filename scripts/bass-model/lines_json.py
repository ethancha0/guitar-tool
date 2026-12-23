"""Writes the labelled lines as raw floats plus lines.json, for app_lines.mjs."""
import json,os
from lines_io import lines
os.makedirs('lines/raw',exist_ok=True);L=[]
for n,x,sr,ev in lines():
    f=os.path.abspath(f'lines/raw/{n}.f32'); x.astype('<f4').tofile(f); L.append(dict(file=f,sr=sr,notes=ev))
json.dump(L,open('lines/lines.json','w'))
