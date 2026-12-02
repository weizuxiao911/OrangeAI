"""把成片、封面、海报、口播稿、语音整理到 dist/。"""
import json, os, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
DIST = os.path.join(WS, "dist")
os.makedirs(DIST, exist_ok=True)
import timeline

script, scenes, total = timeline.load()
LABELS = {"s1_hook": "开场钩子", "s2_reveal": "产品亮相", "s3_delivery": "一句话到交付",
          "s4_experts": "专家与技能", "s5_connect": "插件与执行", "s6_schedule": "定时任务",
          "s7_assets": "全格式素材", "s9_case": "工作日串烧", "s8_outro": "收尾"}
names = {s["id"]: LABELS.get(s["id"], s["id"]) for s in scenes}

def tc(x):
    return "%d:%02d" % (int(x // 60), int(x % 60))

lines = ["# 橙子AI 宣传片 · 口播稿", "",
         "> 总时长 %s｜口播 44 句｜逐句合成，字幕按真实音频时长对齐" % tc(total), ""]
for s in scenes:
    lines.append("## %s　%s–%s" % (names.get(s["id"], s["id"]), tc(s["start"]), tc(s["start"] + s["dur"])))
    lines.append("")
    for ln in s["lines"]:
        lines.append("- `%s`　%s" % (tc(ln["start"]), ln["text"]))
    lines.append("")
open(os.path.join(DIST, "06_口播稿.md"), "w", encoding="utf-8").write("\n".join(lines))

def copy(src, dst):
    if os.path.exists(src):
        shutil.copy2(src, os.path.join(DIST, dst))
        print(" +", dst)
    else:
        print(" ! missing", src)

copy(os.path.join(WS, "橙子AI_宣传片_竖屏1080x1920.mp4"), "01_宣传片_竖屏_1080x1920.mp4")
copy(os.path.join(WS, "橙子AI_宣传片_1080p.mp4"), "02_宣传片_横屏_1920x1080.mp4")
copy(os.path.join(WS, "封面_竖屏1080x1920.png"), "03_封面_竖屏.png")
copy(os.path.join(WS, "封面_横屏1920x1080.png"), "04_封面_横屏.png")
copy(os.path.join(DIST, "宣传海报_1080x1440.png"), "05_宣传海报.png")
copy(os.path.join(WS, "制作说明.md"), "08_制作说明.md")

subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(WS, ".tmp", "voice.wav"),
                "-c:a", "libmp3lame", "-b:a", "192k", os.path.join(DIST, "07_口播配音.mp3")], check=True)
print(" + 07_口播配音.mp3")
