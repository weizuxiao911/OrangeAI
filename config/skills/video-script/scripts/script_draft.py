"""从 style-spec.json 生成 script.json 骨架并校验。"""
from __future__ import annotations

import argparse
import json
from pathlib import Path


def cmd_draft(args: argparse.Namespace) -> None:
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    scenes = []
    for s in spec.get("scenes", []):
        lines = [f"请补充 {s.get('id', '场景')} 的第 1 句台词（15-30 字）"]
        scenes.append({"id": s.get("id", "s1"), "lines": lines, "visual": s.get("shot_size", "")})
    script = {
        "voice": {"instruct": "用自然、清晰、亲切的语气说这句话。<|endofprompt|>", "speed": 1.0, "prompt": "zero_shot_prompt.wav"},
        "scenes": scenes,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(script, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"written": str(out), "scenes": len(scenes)}, ensure_ascii=False))


def cmd_check(args: argparse.Namespace) -> None:
    script = json.loads(Path(args.script).read_text(encoding="utf-8"))
    ok = isinstance(script.get("scenes"), list) and len(script["scenes"]) > 0
    for scene in script.get("scenes", []):
        ok = ok and isinstance(scene.get("lines"), list) and all(isinstance(x, str) and x.strip() for x in scene["lines"])
    print(json.dumps({"ok": ok, "scenes": len(script.get("scenes", []))}, ensure_ascii=False))
    if not ok:
        raise SystemExit(2)


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command", required=True)
    d = sub.add_parser("draft")
    d.add_argument("--spec", required=True)
    d.add_argument("--out", required=True)
    d.set_defaults(func=cmd_draft)
    c = sub.add_parser("check")
    c.add_argument("--script", required=True)
    c.set_defaults(func=cmd_check)
    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
