"""竖屏 1080x1920 渲染：同一时间轴与音频，竖屏构图。"""
import json, os, subprocess, sys, time as _time
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
import viz, scenes_v as S
from viz import WHITE, F, clamp

W, H = 1080, 1920
FPS = 30


def caption(img, cue, dark, t):
    if cue is None:
        return
    a = min(clamp((t - cue["start"]) / 0.15), clamp((cue["end"] - t) / 0.2))
    if a <= 0:
        return
    f = F(46, "bold")
    text = cue["text"]
    lines = viz.wrap(text, f, 900)
    if len(lines) > 2:
        mid = len(text) // 2
        best, bd = 0, 10 ** 9
        for i in range(6, len(text) - 6):
            if text[i] in "，、；： ":
                if abs(i - mid) < bd:
                    best, bd = i, abs(i - mid)
        lines = [text[:best].strip("，"), text[best:].strip("，")]
    d = ImageDraw.Draw(img)
    lh = 62
    plate_h = len(lines) * lh + 34
    plate = Image.new("RGBA", (W, plate_h + 20), (0, 0, 0, 0))
    pd = ImageDraw.Draw(plate)
    pd.rounded_rectangle([40, 10, W - 40, plate_h + 6], 28, fill=(16, 12, 10, int(150 * a)))
    img.alpha_composite(plate, (0, H - 150 - len(lines) * lh - 18))
    y0 = H - 150 - len(lines) * lh
    for i, ln in enumerate(lines):
        tw = d.textlength(ln, font=f)
        x = (W - tw) / 2
        y = y0 + i * lh
        fill = (255, 252, 246, int(250 * a)) if dark else (255, 255, 255, int(252 * a))
        d.text((x, y), ln, font=f, fill=fill, stroke_width=7,
               stroke_fill=(18, 14, 11, int(215 * a)))


def render_scene(sc, cues, out_path, prev_col, next_col):
    n = int(sc["dur"] * FPS)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-", "-an",
           "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", out_path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    fn = getattr(S, sc["id"])
    t0 = _time.time()
    dark = getattr(fn, "dark", False)
    for i in range(n):
        t = i / FPS
        img = Image.new("RGBA", (W, H), (0, 0, 0, 255))
        fn(img, t, sc)
        if t < sc["dur"] - 3.0:
            caption(img, cue_at(cues, sc["start"] + t), dark, sc["start"] + t)
        vin = clamp(1 - t / 0.18) if t < 0.18 else 0
        vout = clamp(1 - (sc["dur"] - t) / 0.2) if sc["dur"] - t < 0.2 else 0
        if vin > 0.002:
            img.alpha_composite(Image.new("RGBA", (W, H), prev_col + (int(240 * vin),)))
        if vout > 0.002:
            img.alpha_composite(Image.new("RGBA", (W, H), next_col + (int(240 * vout),)))
        p.stdin.write(img.convert("RGB").tobytes())
        if i % 60 == 0 and i:
            print("  %s %d/%d %.1ffps" % (sc["id"], i, n, i / (_time.time() - t0)), flush=True)
    p.stdin.close(); p.wait()
    print("  -> %s %.1fs" % (out_path, _time.time() - t0), flush=True)


def cue_at(cues, t):
    for c in cues:
        if c["start"] - 0.05 <= t <= c["end"] + 0.12:
            return c
    return None


def main():
    import timeline
    _, scenes, total = timeline.load()
    cues = timeline.subtitles(scenes)
    out_dir = os.path.join(WS, ".tmp", "clips_v")
    os.makedirs(out_dir, exist_ok=True)
    only = sys.argv[1] if len(sys.argv) > 1 else None
    dark_ids = {"s1_hook", "s5_connect", "s8_outro"}
    for sc in scenes:
        if only and sc["id"] != only:
            continue
        idx = scenes.index(sc)
        prev_col = (16, 12, 9) if (idx > 0 and scenes[idx - 1]["id"] in dark_ids) else (249, 244, 236)
        next_col = (16, 12, 9) if (idx + 1 < len(scenes) and scenes[idx + 1]["id"] in dark_ids) else (249, 244, 236)
        print("[v] %s %.1fs" % (sc["id"], sc["dur"]), flush=True)
        render_scene(sc, cues, os.path.join(out_dir, sc["id"] + ".mp4"), prev_col, next_col)
    print("done", flush=True)


if __name__ == "__main__":
    main()
