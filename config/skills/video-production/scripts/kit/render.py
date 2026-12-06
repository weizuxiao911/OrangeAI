#!/usr/bin/env python3
"""逐帧渲染：把确定性时间轴压成图片序列，支持分片并行与断点续传。

用法：
  python3 render.py --project <dir> --html render/index.html --out frames [--shard 0 --shards 3]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--html", required=True, help="相对项目的 html 路径，或绝对路径")
    ap.add_argument("--out", default="frames")
    ap.add_argument("--shard", type=int, default=0)
    ap.add_argument("--shards", type=int, default=1)
    ap.add_argument("--fps", type=float, default=0)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--end", type=float, default=0.0)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    a = ap.parse_args()

    project = Path(a.project).resolve()
    tl = json.loads((project / "build" / "timeline.json").read_text(encoding="utf-8"))
    fps = a.fps or tl.get("fps", 30)
    canvas = tl.get("canvas", {})
    width = a.width or canvas.get("width", 1080)
    height = a.height or canvas.get("height", 1920)
    end = a.end or tl["total"]
    html = Path(a.html)
    if not html.is_absolute():
        html = project / html
    out = project / a.out
    out.mkdir(parents=True, exist_ok=True)

    total = int(round((end - a.start) * fps))
    made = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--hide-scrollbars", "--force-device-scale-factor=1"])
        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
        page.add_init_script("window.__TIMELINE__ = " + json.dumps(tl, ensure_ascii=False) + ";")
        page.goto("file://" + str(html))
        page.wait_for_function("window.__ready === true", timeout=30000)
        for i in range(total):
            if i % a.shards != a.shard:
                continue
            t = a.start + i / fps
            idx = int(round(t * fps))          # 帧号 = 绝对时间 × fps，跨分片/续渲都能对齐
            f = out / f"f{idx:05d}.jpg"
            if f.exists() and f.stat().st_size > 5000:
                continue
            page.evaluate("t => window.setTime(t)", t)
            page.screenshot(path=str(f), type="jpeg", quality=a.quality)
            made += 1
            if made % 100 == 0:
                print(f"shard {a.shard}: {made} frames", flush=True)
        browser.close()

    # 缺帧核对（缺号会让 ffmpeg 静默截断）
    have = set(int(p.stem[1:]) for p in out.glob("f*.jpg"))
    lo, hi = int(round(a.start * fps)), int(round(end * fps))
    missing = [i for i in range(lo, hi) if i not in have]
    print(json.dumps({"shard": a.shard, "rendered": made, "frames_on_disk": len(have), "missing": len(missing),
                      "first_missing": missing[:5]}, ensure_ascii=False))
    return 0 if not missing else 4


if __name__ == "__main__":
    sys.exit(main())
