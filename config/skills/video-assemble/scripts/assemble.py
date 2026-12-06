"""拼接分段画面并混入配音，输出成片与交付清单。"""
from __future__ import annotations

import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--workspace", required=True)
    p.add_argument("--ratio", default="9:16")
    args = p.parse_args()
    ws = Path(args.workspace).resolve()
    root = ws / ".video"
    clips_dir = root / "clips"
    dist = root / "dist"
    dist.mkdir(parents=True, exist_ok=True)
    plan = json.loads((clips_dir / "plan.json").read_text(encoding="utf-8"))
    files = []
    for item in plan.get("clips", []):
        path = clips_dir / item.get("file", "")
        if item.get("status") != "done" or not path.is_file():
            raise SystemExit(f"片段未完成或缺失：{item.get('id')}")
        files.append(path)
    if not files:
        raise SystemExit("没有可合成的片段")
    list_file = dist / "concat.txt"
    list_file.write_text("".join(f"file '{f}'\n" for f in files), encoding="utf-8")
    width, height = (1080, 1920) if args.ratio == "9:16" else (1920, 1080)
    out = dist / "final.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(list_file),
           "-vf", f"scale={width}:{height}", "-pix_fmt", "yuv420p"]
    audio = root / "audio" / "voice.wav"
    if audio.is_file():
        cmd += ["-i", str(audio), "-c:a", "aac", "-shortest"]
    else:
        cmd += ["-an"]
    cmd.append(str(out))
    subprocess.run(cmd, check=True)
    manifest = {
        "final": str(out),
        "ratio": args.ratio,
        "audio": str(audio) if audio.is_file() else None,
        "subtitles": str(root / "subtitles.srt") if (root / "subtitles.srt").is_file() else None,
        "script": str(root / "script.json"),
        "style_spec": str(root / "style-spec.json"),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    (dist / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
