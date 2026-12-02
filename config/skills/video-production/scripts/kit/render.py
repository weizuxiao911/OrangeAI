"""渲染：按时间轴逐帧生成各场景，输出 silent mp4 分段 + 字幕 cue 表。"""
import json
import os
import subprocess
import sys
import time as _time

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)

import viz
from viz import ACCENT, DARK, INK, WHITE, F, clamp, eio, seg
import scenes as S

W, H = 1920, 1080
FPS = 30


def draw_subtitle(img, cue, dark, t):
    if cue is None:
        return
    a = 1.0
    fade_in = clamp((t - cue["start"]) / 0.18)
    fade_out = clamp((cue["end"] - t) / 0.22)
    a = min(fade_in, fade_out)
    if a <= 0:
        return
    f = F(44, "medium")
    maxw = 1400
    text = cue["text"]
    lines = viz.wrap(text, f, maxw)
    if len(lines) > 2:
        # 尽量两行：按字符均分
        mid = len(text) // 2
        best, bestd = 0, 1e9
        for i in range(6, len(text) - 6):
            if text[i] in "，、；： ":
                d = abs(i - mid)
                if d < bestd:
                    best, bestd = i, d
        if best:
            lines = [text[:best].strip("，"), text[best:].strip("，")]
    d = ImageDraw.Draw(img)
    lh = 62
    total_h = len(lines) * lh
    y0 = H - 96 - total_h
    for i, ln in enumerate(lines):
        tw = d.textlength(ln, font=f)
        x = (W - tw) / 2
        y = y0 + i * lh
        if dark:
            for ox, oy in ((2, 3), (-2, 3), (2, -2), (-2, -2), (0, 4)):
                d.text((x + ox, y + oy), ln, font=f, fill=(10, 8, 6, int(150 * a)))
            d.text((x, y), ln, font=f, fill=(250, 246, 240, int(245 * a)))
        else:
            for ox, oy in ((0, 2), (0, -1)):
                d.text((x + ox, y + oy), ln, font=f, fill=(255, 253, 249, int(190 * a)))
            d.text((x, y), ln, font=f, fill=(38, 32, 27, int(240 * a)))


def cue_at(cues, t):
    for c in cues:
        if c["start"] - 0.05 <= t <= c["end"] + 0.12:
            return c
    return None


DARK_COL = (16, 12, 9)
LIGHT_COL = (249, 244, 236)


def render_scene(sc, cues, out_path, dark, fps=FPS, prev_col=LIGHT_COL, next_col=LIGHT_COL):
    n = int(sc["dur"] * fps)
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(fps), "-i", "-",
        "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", out_path,
    ]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    fn = getattr(S, sc["id"], None) or getattr(S, "s_" + sc["visual"])
    t0 = _time.time()
    for i in range(n):
        t = i / fps
        img = Image.new("RGBA", (W, H), (0, 0, 0, 255))
        fn(img, t, sc)
        g = t / max(0.001, sc["dur"])
        cue = None if t > sc["dur"] - 3.0 else cue_at(cues, sc["start"] + t)
        draw_subtitle(img, cue, dark, sc["start"] + t)
        # 场次进出：从上一场的底色过渡进来，再交给下一场
        veil_in = clamp(1 - t / 0.24) if t < 0.24 else 0.0
        veil_out = clamp(1 - (sc["dur"] - t) / 0.26) if sc["dur"] - t < 0.26 else 0.0
        if veil_in > 0.001:
            img.alpha_composite(Image.new("RGBA", (W, H), prev_col + (int(255 * veil_in * 0.96),)))
        if veil_out > 0.001:
            img.alpha_composite(Image.new("RGBA", (W, H), next_col + (int(255 * veil_out * 0.96),)))
        p.stdin.write(img.convert("RGB").tobytes())
        if i % 60 == 0 and i:
            el = _time.time() - t0
            print("  %s %d/%d  %.1ffps" % (sc["id"], i, n, i / el), flush=True)
    p.stdin.close()
    p.wait()
    print("  -> %s  %.1fs" % (out_path, _time.time() - t0), flush=True)


def main():
    import timeline
    script, scenes, total = timeline.load()
    cues = timeline.subtitles(scenes)
    out_dir = os.path.join(WS, ".tmp", "clips")
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(WS, ".tmp", "timeline.json"), "w", encoding="utf-8") as f:
        json.dump({"scenes": scenes, "cues": cues, "total": total}, f, ensure_ascii=False, indent=2)
    only = sys.argv[1] if len(sys.argv) > 1 else None
    darks = {"s1_hook", "s5_connect", "s8_outro"}
    for sc in scenes:
        if only and sc["id"] != only:
            continue
        idx = scenes.index(sc)
        prev_col = DARK_COL if (idx > 0 and scenes[idx - 1]["id"] in darks) else LIGHT_COL
        next_col = DARK_COL if (idx + 1 < len(scenes) and scenes[idx + 1]["id"] in darks) else LIGHT_COL
        print("[scene] %s %.2fs" % (sc["id"], sc["dur"]), flush=True)
        render_scene(sc, cues, os.path.join(out_dir, sc["id"] + ".mp4"), sc["id"] in darks,
                     prev_col=prev_col, next_col=next_col)
    print("done", flush=True)


if __name__ == "__main__":
    main()
