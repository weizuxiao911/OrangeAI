#!/usr/bin/env python3
"""成片自检：按 G1–G6 打印可读门禁表，FAIL 时退出码非 0。
G7 只输出对标实测数字（镜头密度/字幕行/字号/BGM），达标判定归总制片。
所有目标值从 style-spec.json 的 delivery 读，不在本文件写死。

  python3 audit.py --project <dir> [--video <file>]
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np


def sh(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def scene_static_window(tl, scene):
    """取镜头靠后、且不在元素入场窗口内的一段时间。"""
    span = scene["end"] - scene["start"]
    start = scene["start"] + max(0.35, span - 0.9)
    return start, 0.6


def audio_env(video, sr=16000):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", video, "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                         capture_output=True).stdout
    s = np.frombuffer(raw, dtype="<i2").astype(float)
    win = 160
    return np.array([np.abs(s[i:i + win]).mean() for i in range(0, len(s) - win, win)]), 0.01


from PIL import ImageFilter


def check(tl, video: Path, project_frames: Path | None = None, delivery: dict | None = None):
    rows = []
    delivery = delivery or {}

    # G1 时间轴一致性
    g1 = sh([sys.executable, str(Path(__file__).with_name("timeline.py")), "check", "--project", str(video.parents[1])])
    rows.append(("G1 时间轴一致", g1.returncode == 0, g1.stdout.strip()[:160] or g1.stderr.strip()[:160]))

    # G5 规格
    probe = json.loads(sh(["ffprobe", "-v", "error", "-show_entries",
                           "format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels",
                           "-of", "json", str(video)]).stdout)
    v = next(s for s in probe["streams"] if s["codec_type"] == "video")
    a = next((s for s in probe["streams"] if s["codec_type"] == "audio"), {})
    spec_ok = v.get("pix_fmt") == "yuv420p" and a.get("channels") == 2
    rows.append(("G5 规格", spec_ok,
                 f'{v["codec_name"]} {v["width"]}x{v["height"]} {v["r_frame_rate"]} {v.get("pix_fmt")} / '
                 f'{a.get("codec_name")} {a.get("sample_rate")}Hz {a.get("channels")}ch'))

    loud = sh(["ffmpeg", "-hide_banner", "-i", str(video), "-af", "ebur128=framelog=quiet", "-f", "null", "-"]).stderr
    m = re.search(r"I:\s+(-?\d+\.\d+) LUFS", loud)
    lufs = float(m.group(1)) if m else None
    black = sh(["ffmpeg", "-hide_banner", "-i", str(video), "-vf", "blackdetect=d=0.12:pix_th=0.10", "-an", "-f", "null", "-"]).stderr
    blacks = [l for l in black.splitlines() if "black_start" in l]
    target_lufs = delivery.get("target_lufs", -16)
    rows.append(("G5 响度/黑场", lufs is not None and abs(lufs - target_lufs) <= 2 and not blacks,
                 f"{lufs} LUFS（目标 {target_lufs}±2）/ 黑场 {len(blacks)} 段"))

    # G2 音画对齐
    env, step = audio_env(str(video))
    th = env.max() * 0.05
    beats = tl["beats"]
    offs = []
    for i, b in enumerate(beats):
        prev_end = beats[i - 1]["start"] + beats[i - 1]["duration"] if i else 0
        if b["start"] - prev_end < 0.3:
            continue
        lo, hi = int((prev_end + 0.05) / step), int((b["start"] + 0.45) / step)
        hit = np.where(env[lo:hi] > th)[0]
        if len(hit):
            offs.append(lo * step + hit[0] * step - b["start"])
    mean_off = float(np.mean(np.abs(offs))) if offs else 99
    max_off = float(np.max(np.abs(offs))) if offs else 99
    rows.append(("G2 音画对齐", mean_off < 0.08 and max_off < 0.15,
                 f"样本 {len(offs)} 句 / 平均 {mean_off:.3f}s / 最大 {max_off:.3f}s"))

    # G3 画面稳定：优先量渲染源帧（编码噪声不该掩盖真实位移）
    worst, detail, method = 0.0, [], ""
    from PIL import Image
    frames_dir = project_frames
    for s in tl["scenes"]:
        t0, dur = scene_static_window(tl, s)
        imgs = []
        if frames_dir and frames_dir.exists():
            idxs = [int(round((t0 + i / 15) * tl.get("fps", 30))) for i in range(int(dur * 15))]
            imgs = [frames_dir / f"f{i:05d}.jpg" for i in idxs if (frames_dir / f"f{i:05d}.jpg").exists()]
            method = "渲染源帧"
        if not imgs:
            tmp = video.parent / ".audit_tmp"
            tmp.mkdir(exist_ok=True)
            for f in tmp.glob("*.jpg"):
                f.unlink()
            sh(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-ss", f"{t0:.3f}", "-t", f"{dur:.3f}",
                "-vf", "fps=15,scale=540:-2", str(tmp / "f%03d.jpg")])
            imgs = sorted(tmp.glob("f*.jpg"))
            method = "成片解码"
        prev, ds = None, []
        for f in imgs:
            img = Image.open(f).convert("L")
            if method == "成片解码":
                img = img.filter(ImageFilter.GaussianBlur(1.0))
            img = img.crop((0, 0, img.width, int(img.height * 0.70)))   # 排除字幕换行
            arr = np.asarray(img, dtype=float)
            if prev is not None:
                ds.append(float(np.abs(arr - prev).mean()))
            prev = arr
        if ds:
            detail.append(f'{s["id"]}:{np.mean(ds):.2f}')
            worst = max(worst, float(np.mean(ds)))
    limit = 1.2 if method == "渲染源帧" else 1.5
    rows.append(("G3 画面稳定", worst < limit, f'{method} / 均值 ' + " / ".join(detail)))

    # G4 字幕
    srt = video.parent / "06_字幕_中文.srt"
    n_lines = len(tl["srt"])
    long_lines = [l["text"] for l in tl["srt"] if len(l["text"]) > 34]
    max_chars = delivery.get("line_chars", [7, 13])[1]
    long_lines = [l["text"] for l in tl["srt"] if len(l["text"]) > max_chars + 6]
    rows.append(("G4 字幕", srt.exists() and not long_lines,
                 f"字幕 {n_lines} 条 / 超长 {len(long_lines)} 条（上限 {max_chars}+6）"))

    # G6 物料
    want = ["06_字幕_中文.srt", "07_口播稿_时间码.md", "08_纯人声.mp3"]
    miss = [w for w in want if not (video.parent / w).exists()]
    rows.append(("G6 物料", not miss, "缺：" + ", ".join(miss) if miss else "字幕/口播稿/纯人声齐全"))

    # G7 对标：只输出实测数字，达标判定归总制片（质检员无验收权）。
    g7 = []
    if tl.get('scenes'):
        spans = [s['end'] - s['start'] for s in tl['scenes']]
        g7.append(f"镜头 {len(spans)} 个 / 单镜均值 {np.mean(spans):.2f}s / 最大 {max(spans):.2f}s（上限 {delivery.get('max_shot_duration', 2.0)}s）")
    ref = delivery.get('reference_metrics') or {}
    g7.append(f"字幕 {len(tl.get('srt', []))} 行（参考 {ref.get('line_count', '未设')}）")
    g7.append(f"BGM 期望 {delivery.get('bgm', '未设')} / 实测响度 {lufs} LUFS")
    rows.append(('G7 对标（供总制片核）', None, '；'.join(g7)))

    ok = all(r[1] is not False for r in rows)
    duration = round(float(probe["format"]["duration"]), 2)
    size_mb = round(int(probe["format"]["size"]) / 1e6, 2)
    print(f"{'门禁':<14}{'结果':<6}详情")
    for name, passed, detail in rows:
        print(f"{name:<14}{'PASS' if passed else ('SKIP' if passed is None else 'FAIL'):<6}{detail}")
    print(json.dumps({"ok": ok, "duration": duration, "size_mb": size_mb}, ensure_ascii=False))

    # 把结论落盘：UI 与 state.py sync 都靠 dist/10_自检报告.md 判定“质检员已完成”。
    report = video.parent / "10_自检报告.md"
    lines = [
        "# 自检报告",
        "",
        f"- 成片：`{video.name}`",
        f"- 时长：{duration}s　大小：{size_mb} MB",
        f"- 结论：**{'PASS' if ok else 'FAIL'}**",
        "",
        "| 门禁 | 结果 | 详情 |",
        "| --- | --- | --- |",
    ]
    for name, passed, detail in rows:
        verdict = "PASS" if passed else ("SKIP" if passed is None else "FAIL")
        lines.append(f"| {name} | {verdict} | {detail} |")
    report.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(report)}, ensure_ascii=False))
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--video", default="")
    ap.add_argument("--frames", default="frames", help="渲染源帧目录（存在则优先用它测量）")
    a = ap.parse_args()
    project = Path(a.project).resolve()
    tl = json.loads((project / "build" / "timeline.json").read_text(encoding="utf-8"))
    spec_path = project / "style-spec.json"
    delivery = json.loads(spec_path.read_text(encoding="utf-8")).get("delivery", {}) if spec_path.exists() else {}
    if a.video:
        video = Path(a.video)
    else:
        found = sorted((project / "dist").glob("*.mp4"))
        if not found:
            raise SystemExit("dist/ 里没有 mp4")
        video = found[0]
    frames = project / a.frames if a.frames else project / "frames"
    return check(tl, video, frames, delivery)


if __name__ == "__main__":
    sys.exit(main())
