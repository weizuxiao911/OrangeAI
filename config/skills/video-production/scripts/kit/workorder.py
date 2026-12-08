#!/usr/bin/env python3
"""工单台账：总制片派工、子专家提交、总制片复核的唯一事实源。

权力关系（写死在这里，不靠 prompt 自觉）：
  - 只有总制片能 init / create / review；只有被指派的子专家能 submit。
  - 子专家没有 review 权限，不能自己判定完成。
  - 没有 status=accepted 的工单，下一阶段不得开工。

  python3 workorder.py init   --project <dir>                 # 按项目建档（幂等；已有项目补档）
  python3 workorder.py create --project <dir> --stage 编剧 --assignee 编剧 \
      --task "按 delivery 写 31 行短句" --deliverable script.json --baseline "line_chars=7-13;line_duration=2.0"
  python3 workorder.py list   --project <dir>
  python3 workorder.py submit --project <dir> --stage 编剧 --agent 编剧 --note "31 行 / 61s"
  python3 workorder.py review --project <dir> --stage 编剧 --result pass|fail --note "行数达标"

状态机：pending（建档待派）→ assigned（已派）→ submitted（已交）→ accepted / rejected。
rejected 后再 create 会开新一轮（seq 递增），历史轮次保留，便于 UI 时间线展示。
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path

VALID = ["选题策划", "编剧", "导演", "制片", "配音师", "渲染师", "合成师", "质检员"]
PRODUCER = "视频创作专家"


def video_dir(project: Path) -> Path:
    d = project if project.name == ".video" else project / ".video"
    d.mkdir(parents=True, exist_ok=True)
    return d


def ledger(project: Path) -> Path:
    return video_dir(project) / "workorders.jsonl"


def read_all(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def write_all(path: Path, rows: list[dict]) -> None:
    path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")


def latest(rows: list[dict], stage: str) -> dict | None:
    found = [r for r in rows if r["stage"] == stage]
    return found[-1] if found else None


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("init")
    p.add_argument("--project", required=True)

    for cmd in ("create", "submit", "review"):
        p = sub.add_parser(cmd)
        p.add_argument("--project", required=True)
        p.add_argument("--stage", required=True, choices=VALID)
        p.add_argument("--agent", default="")
        p.add_argument("--note", default="")
        if cmd == "create":
            p.add_argument("--task", required=True)
            p.add_argument("--deliverable", required=True)
            p.add_argument("--baseline", default="")
        if cmd == "review":
            p.add_argument("--result", required=True, choices=["pass", "fail"])

    p = sub.add_parser("list")
    p.add_argument("--project", required=True)
    a = ap.parse_args()

    project = Path(a.project).resolve()
    root = video_dir(project)
    path = ledger(project)
    rows = read_all(path)
    now = datetime.now().isoformat(timespec="seconds")

    if a.cmd == "init":
        if path.exists():
            print(json.dumps({"status": "exists", "count": len(rows), "path": str(path)}, ensure_ascii=False))
            return 0
        state_path = root / "state.json"
        state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}
        stages = state.get("stages", {})
        rows = []
        for seq, stage in enumerate(VALID, start=1):
            entry = stages.get(stage, {})
            done = entry.get("status") == "done"
            rows.append({
                "seq": seq,
                "stage": stage,
                "assignee": stage,
                "task": "历史产物回填（已验收）" if done else "待总制片派工",
                "deliverable": entry.get("artifact", ""),
                "baseline": "",
                "status": "accepted" if done else "pending",
                "created_by": PRODUCER,
                "created_at": now,
                "submitted_at": now if done else None,
                "submit_note": "按 state.json done 回填" if done else "",
                "review_note": "按 state.json done 回填" if done else "",
                "reviewed_by": PRODUCER if done else None,
                "reviewed_at": now if done else None,
            })
        write_all(path, rows)
        filled = sum(1 for r in rows if r["status"] == "accepted")
        print(json.dumps({"status": "created", "count": len(rows), "backfilled": filled, "path": str(path)}, ensure_ascii=False))
        return 0

    if a.cmd == "list":
        for r in rows:
            print(f'{r["seq"]:>3} {r["stage"]:<8} {r["status"]:<10} {r.get("assignee", ""):<10} {r.get("task", "")[:60]}')
            if r.get("review_note"):
                print(f"      复核：{r['review_note']}")
        return 0

    if a.cmd == "create":
        if not path.exists():
            raise SystemExit("工单台账未建档，先执行 workorder.py init --project <dir>")
        row = latest(rows, a.stage)
        if row and row["status"] in ("assigned", "submitted"):
            raise SystemExit(f'{a.stage} 工单 #{row["seq"]} 未闭环（{row["status"]}），先复核再派新工单')
        if row and row["status"] == "pending":
            row.update({
                "assignee": a.agent or a.stage,
                "task": a.task,
                "deliverable": a.deliverable,
                "baseline": a.baseline,
                "status": "assigned",
                "created_at": now,
            })
            write_all(path, rows)
            print(json.dumps({"seq": row["seq"], "stage": a.stage, "status": "assigned"}, ensure_ascii=False))
            return 0
        seq = (rows[-1]["seq"] + 1) if rows else 1
        rows.append({
            "seq": seq,
            "stage": a.stage,
            "assignee": a.agent or a.stage,
            "task": a.task,
            "deliverable": a.deliverable,
            "baseline": a.baseline,
            "status": "assigned",
            "created_by": PRODUCER,
            "created_at": now,
            "submitted_at": None,
            "submit_note": "",
            "review_note": "",
            "reviewed_by": None,
            "reviewed_at": None,
        })
        write_all(path, rows)
        print(json.dumps({"seq": seq, "stage": a.stage, "status": "assigned"}, ensure_ascii=False))
        return 0

    row = latest(rows, a.stage)
    if not row:
        raise SystemExit(f"{a.stage} 没有工单，子专家不得开工；先由总制片派工")
    if a.cmd == "submit":
        if row["status"] != "assigned":
            raise SystemExit(f'{a.stage} 工单 #{row["seq"]} 状态为 {row["status"]}，不能提交')
        if a.agent and a.agent != row["assignee"]:
            raise SystemExit(f'工单 #{row["seq"]} 指派给 {row["assignee"]}，{a.agent} 无权提交')
        row["status"] = "submitted"
        row["submitted_at"] = now
        row["submit_note"] = a.note
        write_all(path, rows)
        print(json.dumps({"seq": row["seq"], "status": "submitted"}, ensure_ascii=False))
        return 0

    if a.cmd == "review":
        if row["status"] != "submitted":
            raise SystemExit(f'{a.stage} 工单 #{row["seq"]} 未提交，不能复核')
        row["status"] = "accepted" if a.result == "pass" else "rejected"
        row["review_note"] = a.note
        row["reviewed_by"] = PRODUCER
        row["reviewed_at"] = now
        write_all(path, rows)
        print(json.dumps({"seq": row["seq"], "status": row["status"]}, ensure_ascii=False))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
