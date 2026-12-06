"""交付自检：只核对完整性与规格一致性，不替用户做价值判断。"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--workspace", required=True)
    args = p.parse_args()
    root = Path(args.workspace).resolve() / ".video"
    issues: list[str] = []
    for name in ("style-spec.json", "script.json"):
        f = root / name
        if not f.is_file():
            issues.append(f"缺少 {name}")
        else:
            try:
                json.loads(f.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                issues.append(f"{name} 不是合法 JSON")
    plan_file = root / "clips" / "plan.json"
    if not plan_file.is_file():
        issues.append("缺少 clips/plan.json")
    else:
        plan = json.loads(plan_file.read_text(encoding="utf-8"))
        for item in plan.get("clips", []):
            f = root / "clips" / item.get("file", "")
            if item.get("status") != "done" or not f.is_file() or f.stat().st_size == 0:
                issues.append(f"片段 {item.get('id')} 未完成")
    final = root / "dist" / "final.mp4"
    if not final.is_file() or final.stat().st_size == 0:
        issues.append("缺少成片 dist/final.mp4")
    manifest = root / "dist" / "manifest.json"
    if not manifest.is_file():
        issues.append("缺少 dist/manifest.json")
    assets = root / "assets.json"
    if assets.is_file():
        data = json.loads(assets.read_text(encoding="utf-8"))
        for item in data if isinstance(data, list) else []:
            if item.get("source") and not item.get("license"):
                issues.append(f"素材 {item.get('id')} 缺少授权信息")
    report = {"ok": not issues, "issues": issues, "checked_at": datetime.now(timezone.utc).isoformat()}
    out_dir = root / "dist"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))
    if issues:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
