#!/usr/bin/env python3
"""合成：音轨对位 / 成片 / 交付物料。

  python3 assemble.py audio   --project <dir>
  python3 assemble.py video   --project <dir> --frames frames [--name 01_成片_竖屏]
  python3 assemble.py deliver --project <dir> [--title 标题]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path


def timeline(project: Path):
    return json.loads((project / "build" / "timeline.json").read_text(encoding="utf-8"))


def audio(project: Path) -> int:
    tl = timeline(project)
    vo = project / "vo"
    beats = tl["beats"]
    out = project / "build" / "audio_mix.m4a"
    out.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-y", "-v", "error"]
    for b in beats:
        cmd += ["-i", str(vo / f"{b['id']}.wav")]
    parts, mix = [], ""
    for i, b in enumerate(beats):
        ms = int(round(b["start"] * 1000))
        parts.append(f"[{i}:a]adelay={ms}|{ms},aformat=sample_fmts=fltp:sample_rates=24000:channel_layouts=mono[a{i}]")
        mix += f"[a{i}]"
    graph = ";".join(parts) + f";{mix}amix=inputs={len(beats)}:normalize=0:dropout_transition=0[mix]"
    graph += f";[mix]apad=whole_dur={tl['total'] + 0.6:.2f},loudnorm=I=-16:TP=-1.5:LRA=9[out]"
    cmd += ["-filter_complex", graph, "-map", "[out]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", str(out)]
    subprocess.run(cmd, check=True)
    print(json.dumps({"audio": str(out), "seconds": tl["total"]}, ensure_ascii=False))
    return 0


def video(project: Path, frames: str, name: str) -> int:
    tl = timeline(project)
    canvas = tl.get("canvas", {})
    w, h = canvas.get("width", 1080), canvas.get("height", 1920)
    fps = tl.get("fps", 30)
    src = project / frames
    audio_mix = project / "build" / "audio_mix.m4a"
    if not audio_mix.exists():
        raise SystemExit("缺少 build/audio_mix.m4a，先跑 assemble.py audio")
    dist = project / "dist"
    dist.mkdir(parents=True, exist_ok=True)
    out = dist / f"{name}.mp4"
    cmd = ["ffmpeg", "-y", "-v", "error", "-framerate", str(fps), "-i", str(src / "f%05d.jpg"), "-i", str(audio_mix),
           "-vf", f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,"
                  f"scale=in_range=pc:out_range=tv,format=yuv420p",
           "-c:v", "libx264", "-preset", "slow", "-crf", "19", "-profile:v", "high",
           "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000",
           "-af", "volume=1.4,alimiter=limit=0.95:level=false",
           "-movflags", "+faststart", "-shortest", str(out)]
    subprocess.run(cmd, check=True)
    print(json.dumps({"video": str(out)}, ensure_ascii=False))
    return 0


def deliver(project: Path, title: str) -> int:
    tl = timeline(project)
    dist = project / "dist"
    dist.mkdir(parents=True, exist_ok=True)

    def ts(t):
        m, s = int(t // 60), t % 60
        return f"{m:02d}:{s:06.3f}".replace(".", ",")

    srt = []
    for i, l in enumerate(tl["srt"]):
        srt.append(f"{i + 1}\n{ts(l['start'])} --> {ts(l['end'])}\n{l['text']}\n")
    (dist / "06_字幕_中文.srt").write_text("\n".join(srt), encoding="utf-8")

    beats = {b["id"]: b for b in tl["beats"]}
    md = [f"# {title} · 口播稿（时间码）\n", f"总时长 {tl['total']:.1f}s\n"]
    for s in tl["scenes"]:
        md.append(f"## {s['chip']}　{s['start']:.1f}s–{s['end']:.1f}s\n")
        for l in s["lines"]:
            first = (l.get("beats") or [None])[0]
            start = beats[first]["start"] if first in beats else l["start"] + s["start"]
            md.append(f"- `{ts(start)}`　{l['text']}")
        md.append("")
    (dist / "07_口播稿_时间码.md").write_text("\n".join(md), encoding="utf-8")

    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(project / "build" / "audio_mix.m4a"),
                    "-c:a", "libmp3lame", "-b:a", "192k", str(dist / "08_纯人声.mp3")], check=True)
    print(json.dumps({"dist": str(dist)}, ensure_ascii=False))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("audio", "video", "deliver"):
        p = sub.add_parser(name)
        p.add_argument("--project", required=True)
        if name == "video":
            p.add_argument("--frames", default="frames")
            p.add_argument("--name", default="01_成片")
        if name == "deliver":
            p.add_argument("--title", default="视频")
    a = ap.parse_args()
    project = Path(a.project).resolve()
    if a.cmd == "audio":
        return audio(project)
    if a.cmd == "video":
        return video(project, a.frames, a.name)
    return deliver(project, a.title)


if __name__ == "__main__":
    sys.exit(main())
