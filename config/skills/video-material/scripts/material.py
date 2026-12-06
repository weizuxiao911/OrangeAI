"""公共视频素材地图：Markdown 地图 + JSON 索引。"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

LIB = Path(__file__).resolve().parents[3] / "lib"
sys.path.insert(0, str(LIB))
from assets import default_root  # noqa: E402

KINDS = ("reference", "clip", "image", "audio", "font", "template", "style-spec")
MAP_TEMPLATE = """# 视频公共素材地图

先读本文件判断类目，再读 `manifest.json` 精确筛选。

## 类目

- `reference/`：参考视频、封面、字幕、分镜帧
- `clip/`：可复用画面/视频片段
- `image/`：图片、贴图、背景
- `audio/`：配乐、音效
- `font/`：字体
- `template/`：脚本、分镜、字幕模板
- `style-spec/`：风格规格样本

## 检索约定

标签用逗号分隔；先按 kind 缩小范围，再按 tags 过滤。命中后加载原始素材，没命中则检索或生成并回流。
"""


def root() -> Path:
    custom = os.environ.get("CHENGZI_VIDEO_ASSETS")
    return Path(custom) if custom else default_root() / "video-assets"


def files(root_dir: Path) -> tuple[Path, Path]:
    return root_dir / "map.md", root_dir / "manifest.json"


def load(root_dir: Path) -> dict:
    _, manifest = files(root_dir)
    if not manifest.exists():
        return {"assets": []}
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"assets": []}
    except (OSError, json.JSONDecodeError):
        return {"assets": []}


def save(root_dir: Path, data: dict) -> None:
    root_dir.mkdir(parents=True, exist_ok=True)
    _, manifest = files(root_dir)
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def cmd_init(args: argparse.Namespace) -> None:
    root_dir = root()
    root_dir.mkdir(parents=True, exist_ok=True)
    for kind in KINDS:
        (root_dir / kind).mkdir(exist_ok=True)
    map_file, _ = files(root_dir)
    if not map_file.exists():
        map_file.write_text(MAP_TEMPLATE, encoding="utf-8")
    save(root_dir, load(root_dir))
    print(json.dumps({"root": str(root_dir), "initialized": True}, ensure_ascii=False))


def cmd_add(args: argparse.Namespace) -> None:
    source_path = Path(args.path).expanduser().resolve()
    if not source_path.is_file():
        raise SystemExit(f"找不到素材：{source_path}")
    if args.kind not in KINDS:
        raise SystemExit(f"未知 kind：{args.kind}")
    root_dir = root()
    cmd_init(args)
    target = source_path
    if args.copy:
        target_dir = root_dir / args.kind
        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / source_path.name
        if target.resolve() != source_path:
            shutil.copy2(source_path, target)
    asset_id = sha256(target)[:16]
    data = load(root_dir)
    entry = {
        "id": asset_id,
        "kind": args.kind,
        "path": str(target),
        "tags": [t.strip() for t in args.tags.split(",") if t.strip()],
        "source": args.source or "",
        "license": args.license or "",
        "size": target.stat().st_size,
        "sha256": sha256(target),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    data["assets"] = [a for a in data.get("assets", []) if a.get("id") != asset_id]
    data["assets"].append(entry)
    save(root_dir, data)
    print(json.dumps(entry, ensure_ascii=False))


def cmd_find(args: argparse.Namespace) -> None:
    wanted = {t.strip().lower() for t in args.tags.split(",") if t.strip()}
    result = []
    for item in load(root()).get("assets", []):
        if args.kind and item.get("kind") != args.kind:
            continue
        tags = {str(t).lower() for t in item.get("tags", [])}
        if wanted and not wanted.issubset(tags):
            continue
        result.append(item)
    print(json.dumps(result[: args.limit], ensure_ascii=False, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init").set_defaults(func=cmd_init)
    add = sub.add_parser("add")
    add.add_argument("--kind", required=True)
    add.add_argument("--path", required=True)
    add.add_argument("--tags", default="")
    add.add_argument("--source", default="")
    add.add_argument("--license", default="")
    add.add_argument("--copy", action="store_true")
    add.set_defaults(func=cmd_add)
    find = sub.add_parser("find")
    find.add_argument("--kind", default="")
    find.add_argument("--tags", default="")
    find.add_argument("--limit", type=int, default=20)
    find.set_defaults(func=cmd_find)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
