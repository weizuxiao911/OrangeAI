import os, sys
from PIL import Image
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
WS=os.path.dirname(HERE)
import scenes_v as S
W,H=1080,1920
sid=sys.argv[1]; times=[float(x) for x in sys.argv[2:]]
import timeline
_, scenes, _ = timeline.load()
sc=[s for s in scenes if s["id"]==sid][0]
os.makedirs(os.path.join(WS,".tmp","prev_v"), exist_ok=True)
for t in times:
    img=Image.new("RGBA",(W,H),(0,0,0,255))
    getattr(S,sid)(img,t,sc)
    p=os.path.join(WS,".tmp","prev_v","%s_%05.1f.png"%(sid,t))
    img.convert("RGB").save(p); print(p)
