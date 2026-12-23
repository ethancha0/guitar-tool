import glob,os,xml.etree.ElementTree as ET,numpy as np,soundfile as sf
R=os.path.expanduser('~/bass-coach-data/lines/data')
def lines():
    for a in sorted(glob.glob(R+'/annotation/*.xml')):
        t=ET.parse(a).getroot(); f=t.findtext('.//audioFileName'); x,sr=sf.read(f'{R}/audio/{f}',dtype='float32')
        ev=[dict(midi=int(e.findtext('pitch')),on=float(e.findtext('onsetSec')),off=float(e.findtext('offsetSec')),string=int(e.findtext('stringNumber')),ps=e.findtext('excitationStyle'),es=e.findtext('expressionStyle')) for e in t.iter('event')]
        yield f[:3],x,sr,ev
