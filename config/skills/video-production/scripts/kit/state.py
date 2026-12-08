#!/usr/bin/env python3
"""项目阶段状态：AI 与 UI 共用的唯一进度事实源。

约定（见 SKILL.md「状态契约」）：
  每阶段产物落盘后必须 set；交接/收尾前必须 sync；UI 只读同一个 .video/state.json。

  python3 state.py init   --project <dir>
  python3 state.py status --project <dir>
  python3 state.py set    --project <dir> --stage 编剧 --status done --agent 编剧 --note "12 句 / 340 字"
  python3 state.py sync   --project <dir>     # 按产物存在性幂等回填（不覆盖已有 done 的备注）
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

# (阶段, 展示用产物路径, 判定完成的 glob/路径)
# 判定必须与 kit 真实输出一致：配音在 vo/、时间轴在 build/、成片在 dist/。
STAGES = [
    ("选题策划", "brief.md", "brief.md"),
    ("编剧", "script.json", "script.json"),
    ("导演", "style-spec.json", "style-spec.json"),
    ("制片", "assets/SOURCES.md", "assets/SOURCES.md"),
    ("配音师", "vo/durations.json", "vo/durations.json"),
    ("渲染师", "frames/", "frames/*.jpg"),
    ("合成师", "dist/*.mp4", "dist/*.mp4"),
    ("质检员", "dist/10_自检报告.md", "dist/10_自检报告.md"),
]


def load(path: Path) -> dict:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {
        "project": str(path.parent),
        "stages": {name: {"status": "pending", "artifact": art} for name, art, _ in STAGES},
    }


def artifact_ready(project: Path, pattern: str) -> bool:
    """产物是否真的产出：文件存在，或 glob 至少命中一个非空文件。"""
    if any(ch in pattern for ch in "*?["):
        for item in project.glob(pattern):
            if item.is_file() and item.stat().st_size > 0:
                return True
        return False
    target = project / pattern
    return target.exists() and (target.is_dir() or target.stat().st_size > 0)


def write_state(path: Path, state: dict) -> None:
    state["updated"] = datetime.now().isoformat(timespec="seconds")
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("init", "status", "set", "sync"):
        p = sub.add_parser(name)
        p.add_argument("--project", required=True)
        if name == "set":
            p.add_argument("--stage", required=True)
            p.add_argument("--status", required=True, choices=["pending", "doing", "done", "failed"])
            p.add_argument("--agent", default="")
            p.add_argument("--note", default="")
    a = ap.parse_args()

    project = Path(a.project).resolve()
    # 兼容两种根：<workspace> 与 <workspace>/.video 本身
    video_dir = project if project.name == ".video" else project / ".video"
    path = video_dir / "state.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    state = load(path)
    root = path.parent

    now = datetime.now().isoformat(timespec="seconds")

    if a.cmd == "init":
        # 项目建档时同步建工单台账；已有台账不动（幂等）。
        workorder = Path(__file__).with_name("workorder.py")
        if workorder.exists():
            import subprocess
            subprocess.run([sys.executable, str(workorder), "init", "--project", str(project)],
                           capture_output=True, text=True)

    if a.cmd == "set":
        if a.stage not in state["stages"]:
            raise SystemExit(f"未知阶段：{a.stage}（可选 {[s for s, _, _ in STAGES]}）")
        state["stages"][a.stage] = {
            "status": a.status,
            "artifact": state["stages"][a.stage].get("artifact", ""),
            "agent": a.agent,
            "note": a.note,
            "at": now,
        }

    if a.cmd == "sync":
        # 幂等：产物齐了就标 done；已有 done 且有人写过的 note 不覆盖。
        for name, art, pattern in STAGES:
            ready = artifact_ready(root, pattern)
            entry = state["stages"].get(name, {"status": "pending", "artifact": art})
            entry["artifact"] = art
            # 质检员：报告存在 ≠ 通过。只有 PASS 才算 done，FAIL 明确标 failed。
            if name == "质检员" and ready:
                report = (root / "dist/10_自检报告.md").read_text(encoding="utf-8", errors="ignore")
                if "FAIL" in report:
                    entry["status"] = "failed"
                    entry["note"] = "自检未通过（见 dist/10_自检报告.md）"
                    entry["at"] = now
                    state["stages"][name] = entry
                    continue
            if ready and entry.get("status") != "done":
                entry["status"] = "done"
                entry["note"] = entry.get("note") or "auto: 产物已存在"
                entry["at"] = now
            elif not ready and entry.get("status") == "done":
                entry["status"] = "pending"
                entry["note"] = "auto: 产物缺失，状态回退"
                entry["at"] = now
            state["stages"][name] = entry

    rows = []
    for name, art, pattern in STAGES:
        st = state["stages"].get(name, {})
        exists = artifact_ready(root, pattern)
        rows.append((name, st.get("status", "pending"), art, exists, st.get("note", "")))

    write_state(path, state)

    print(f"{'阶段':<8}{'状态':<8}{'产物':<22}存在  备注")
    for name, status, art, exists, note in rows:
        warn = "" if (status == "done") == exists else "  ⚠ 状态与产物不符"
        print(f"{name:<8}{status:<8}{art:<22}{'✓' if exists else '✗':<5}{note}{warn}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
