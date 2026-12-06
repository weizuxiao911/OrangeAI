#!/usr/bin/env python3
"""项目阶段状态：让子专家之间的交接可验证，而不是靠口头。

  python3 state.py init   --project <dir>
  python3 state.py status --project <dir>
  python3 state.py set    --project <dir> --stage 编剧 --status done --agent 编剧 --note "12 句 / 340 字"
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

STAGES = [
    ("选题策划", "brief.md"),
    ("编剧", "script.json"),
    ("导演", "style-spec.json"),
    ("制片", "assets/SOURCES.md"),
    ("配音师", "vo/durations.json"),
    ("渲染师", "frames"),
    ("合成师", "dist"),
    ("质检员", "dist/10_自检报告.md"),
]


def load(path: Path) -> dict:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"project": str(path.parent), "stages": {name: {"status": "pending", "artifact": art} for name, art in STAGES}}


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("init", "status", "set"):
        p = sub.add_parser(name)
        p.add_argument("--project", required=True)
        if name == "set":
            p.add_argument("--stage", required=True)
            p.add_argument("--status", required=True, choices=["pending", "doing", "done", "failed"])
            p.add_argument("--agent", default="")
            p.add_argument("--note", default="")
    a = ap.parse_args()

    project = Path(a.project).resolve()
    path = project / ".video" / "state.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    state = load(path)

    if a.cmd == "set":
        if a.stage not in state["stages"]:
            raise SystemExit(f"未知阶段：{a.stage}（可选 {[s for s, _ in STAGES]}）")
        state["stages"][a.stage] = {
            "status": a.status,
            "artifact": state["stages"][a.stage]["artifact"],
            "agent": a.agent,
            "note": a.note,
            "at": datetime.now().isoformat(timespec="seconds"),
        }

    # 实际产物是否存在（状态与文件对不上就在 status 里标红）
    rows = []
    for name, art in STAGES:
        st = state["stages"].get(name, {})
        exists = (project / art).exists()
        rows.append((name, st.get("status", "pending"), art, exists, st.get("note", "")))

    state["updated"] = datetime.now().isoformat(timespec="seconds")
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"{'阶段':<8}{'状态':<8}{'产物':<24}存在  备注")
    for name, status, art, exists, note in rows:
        warn = "" if (status == "done") == exists else "  ⚠ 状态与产物不符"
        print(f"{name:<8}{status:<8}{art:<24}{'✓' if exists else '✗':<5}{note}{warn}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
