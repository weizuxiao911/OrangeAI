import json, os, subprocess
HERE=os.path.dirname(os.path.abspath(__file__)); WS=os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
CLIPS=os.path.join(WS,".tmp","clips_v")
OUT=os.path.join(WS,"橙子AI_宣传片_竖屏1080x1920.mp4")
tl=json.load(open(os.path.join(WS,".tmp","timeline.json"),encoding="utf-8"))
names=[s["id"]+".mp4" for s in tl["scenes"]]
missing=[n for n in names if not os.path.exists(os.path.join(CLIPS,n)) or os.path.getsize(os.path.join(CLIPS,n))<1000]
if missing: raise SystemExit("missing: %s"%missing)
lst=os.path.join(WS,".tmp","clips_v.txt")
open(lst,"w").write("".join("file '%s'\n"%os.path.join(CLIPS,n) for n in names))
cmd=["ffmpeg","-y","-loglevel","error",
 "-f","concat","-safe","0","-i",lst,
 "-i",os.path.join(WS,".tmp","mix.wav"),
 "-vf","eq=contrast=1.02:saturation=1.04,format=yuv420p",
 "-c:v","libx264","-preset","slow","-crf","20","-profile:v","high","-level","4.2",
 "-pix_fmt","yuv420p","-af","loudnorm=I=-16:TP=-1.5:LRA=11",
 "-c:a","aac","-b:a","192k","-ar","48000","-movflags","+faststart","-shortest",OUT]
subprocess.run(cmd,check=True)
print("out:",OUT, round(os.path.getsize(OUT)/1e6,1),"MB")
