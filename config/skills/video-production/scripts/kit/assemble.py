"""合成：拼接分段、套上音频、轻微胶片颗粒与调色，输出成片。"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
CLIPS = os.path.join(WS, ".tmp", "clips")
OUT = os.path.join(WS, "橙子AI_宣传片_1080p.mp4")


def main():
    with open(os.path.join(WS, ".tmp", "timeline.json"), "r", encoding="utf-8") as f:
        tl = json.load(f)
    names = [s["id"] + ".mp4" for s in tl["scenes"]]
    missing = [n for n in names if not os.path.exists(os.path.join(CLIPS, n)) or os.path.getsize(os.path.join(CLIPS, n)) < 1000]
    if missing:
        raise SystemExit("clips missing: %s" % missing)

    lst = os.path.join(WS, ".tmp", "clips.txt")
    with open(lst, "w", encoding="utf-8") as f:
        for n in names:
            f.write("file '%s'\n" % os.path.join(CLIPS, n).replace("'", "'\\''"))

    vf = "noise=alls=3:allf=t+u,eq=contrast=1.025:saturation=1.03:gamma=0.995,vignette=angle=PI/7,format=yuv420p"
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error", "-stats",
        "-f", "concat", "-safe", "0", "-i", lst,
        "-i", os.path.join(WS, ".tmp", "mix.wav"),
        "-vf", vf,
        "-c:v", "libx264", "-preset", "slow", "-crf", "19", "-profile:v", "high", "-level", "4.2",
        "-pix_fmt", "yuv420p", "-x264-params", "keyint=60:min-keyint=30",
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        "-movflags", "+faststart", "-shortest", OUT,
    ]
    print(" ".join(cmd), flush=True)
    subprocess.run(cmd, check=True)
    print("out:", OUT, os.path.getsize(OUT) / 1e6, "MB")


if __name__ == "__main__":
    main()
