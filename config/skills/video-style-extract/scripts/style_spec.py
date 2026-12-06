"""生成/校验详细分镜级 style-spec.json 骨架。"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

REQUIRED = ("meta", "style", "assets", "scenes")


def template(args: argparse.Namespace) -> dict:
    now = datetime.now(timezone.utc).isoformat()
    return {
        "meta": {
            "title": args.title,
            "audience": "",
            "duration_seconds": args.duration,
            "ratio": args.ratio,
            "delivery": ["mp4", "cover", "script", "source-list"],
            "updated_at": now,
        },
        "style": {
            "tags": [t.strip() for t in args.style.split(",") if t.strip()],
            "palette": [],
            "font": "",
            "subtitle": {"size": 46, "stroke": 6, "position": "bottom"},
            "music": {"mood": "", "source": "", "license": ""},
            "rhythm": {"shot_seconds": 3.5, "transition": "veil"},
        },
        "assets": [],
        "scenes": [
            {
                "id": "s1",
                "duration_seconds": 3.5,
                "shot_size": "中景",
                "camera": "缓慢推进",
                "subtitle": "",
                "elements": [],
                "source": "待拆解",
                "instruction": "待补齐：按参考视频镜头规格填写",
            }
        ],
    }


def cmd_init(args: argparse.Namespace) -> None:
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(template(args), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"written": str(out), "scenes": 1}, ensure_ascii=False))


def cmd_check(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    missing = [k for k in REQUIRED if k not in spec]
    scenes = spec.get("scenes", [])
    if not isinstance(scenes, list) or not scenes:
        missing.append("scenes[0]")
    else:
        for i, scene in enumerate(scenes):
            for key in ("id", "duration_seconds", "shot_size", "camera", "subtitle", "elements", "source", "instruction"):
                if key not in scene:
                    missing.append(f"scenes[{i}].{key}")
    if missing:
        print(json.dumps({"ok": False, "missing": missing}, ensure_ascii=False))
        raise SystemExit(2)
    print(json.dumps({"ok": True, "scenes": len(scenes)}, ensure_ascii=False))


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command", required=True)
    init = sub.add_parser("init")
    init.add_argument("--title", default="未命名视频")
    init.add_argument("--duration", type=int, default=60)
    init.add_argument("--ratio", default="9:16")
    init.add_argument("--style", default="")
    init.add_argument("--out", required=True)
    init.set_defaults(func=cmd_init)
    check = sub.add_parser("check")
    check.add_argument("--spec", required=True)
    check.set_defaults(func=cmd_check)
    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
