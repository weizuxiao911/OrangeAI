"""分段渲染计划与片段生成（需要真实画面输入，不生成占位空镜）。"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path


def plan_path(out: Path) -> Path:
    return out / "plan.json"


def cmd_plan(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    script = json.loads(Path(args.script).read_text(encoding="utf-8"))
    durations = {s.get("id"): s.get("duration_seconds", 3.5) for s in spec.get("scenes", [])}
    items = []
    for scene in script.get("scenes", []):
        sid = scene.get("id", "s1")
        items.append({"id": sid, "duration": durations.get(sid, 3.5), "status": "pending", "file": f"{sid}.mp4"})
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    plan_path(out).write_text(json.dumps({"clips": items}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"planned": len(items), "plan": str(plan_path(out))}, ensure_ascii=False))


def cmd_status(args: argparse.Namespace) -> None:
    p = plan_path(Path(args.out))
    data = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"clips": []}
    clips = data.get("clips", [])
    done = sum(1 for c in clips if c.get("status") == "done" and (Path(args.out) / c.get("file", "")).exists())
    print(json.dumps({"total": len(clips), "done": done, "pending": len(clips) - done}, ensure_ascii=False))


def cmd_clip(args: argparse.Namespace) -> None:
    source = Path(args.image).resolve()
    if not source.is_file():
        raise SystemExit("缺少真实画面输入；拒绝生成空镜占位")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    target = out / f"{args.id}.mp4"
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", str(source),
        "-t", str(args.duration), "-r", "30", "-vf", "scale=1080:-2", "-pix_fmt", "yuv420p", str(target),
    ]
    subprocess.run(cmd, check=True)
    p = plan_path(out)
    if p.exists():
        data = json.loads(p.read_text(encoding="utf-8"))
        for clip in data.get("clips", []):
            if clip.get("id") == args.id:
                clip["status"] = "done"
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"clip": str(target), "seconds": args.duration}, ensure_ascii=False))


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command", required=True)
    plan = sub.add_parser("plan")
    plan.add_argument("--spec", required=True)
    plan.add_argument("--script", required=True)
    plan.add_argument("--out", required=True)
    plan.set_defaults(func=cmd_plan)
    status = sub.add_parser("status")
    status.add_argument("--out", required=True)
    status.set_defaults(func=cmd_status)
    clip = sub.add_parser("clip")
    clip.add_argument("--out", required=True)
    clip.add_argument("--id", required=True)
    clip.add_argument("--image", required=True)
    clip.add_argument("--duration", type=float, default=3.5)
    clip.set_defaults(func=cmd_clip)
    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
