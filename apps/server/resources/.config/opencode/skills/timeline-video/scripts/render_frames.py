#!/usr/bin/env python3
"""逐帧渲染 HTML 时间轴动画（Playwright + Chromium）。

用法:
  python3 render_frames.py <html> <outdir> [options]

选项:
  --start N     起始帧（默认 0）
  --end N       结束帧，不含（默认 FPS*TOTAL）
  --fps N       覆盖页面 FPS（默认读 window.FPS）
  --width N     视口宽（默认 1920）
  --height N    视口高（默认 1080）
  --dpr N       截图倍率（默认 2，即 2 倍分辨率录制）
  --samples N   只渲 N 个均匀分布的关键帧，文件名 k-XXXX.png
  --query Q     附加到 file URL 的查询串（默认 record=1）
  --no-skip     不跳过已存在的帧（默认跳过，支持断点续渲）

页面必须提供:
  window.READY  加载完成标志
  window.seek(t) 把画面画到 t 秒（纯函数）
  window.FPS / window.TOTAL
"""
import argparse
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("html")
    ap.add_argument("outdir")
    ap.add_argument("--start", type=int, default=0)
    ap.add_argument("--end", type=int, default=None)
    ap.add_argument("--fps", type=int, default=None)
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--height", type=int, default=1080)
    ap.add_argument("--dpr", type=float, default=2)
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--query", default="record=1")
    ap.add_argument("--no-skip", action="store_true")
    args = ap.parse_args()

    html = Path(args.html).resolve()
    out = Path(args.outdir)
    out.mkdir(parents=True, exist_ok=True)
    url = html.as_uri() + (("?" + args.query) if args.query else "")

    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(
            viewport={"width": args.width, "height": args.height},
            device_scale_factor=args.dpr,
        )
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        page.wait_for_function("() => window.READY === true", timeout=60000)

        fps = args.fps or int(page.evaluate("window.FPS"))
        total = float(page.evaluate("window.TOTAL"))
        frames = int(round(fps * total))
        end = min(args.end or frames, frames)
        start = max(0, args.start)

        if args.samples:
            n = args.samples
            idx = sorted({int(round(i * (frames - 1) / max(1, n - 1))) for i in range(n)})
            targets = [(i, out / f"k-{i:04d}.png") for i in idx]
        else:
            targets = [(i, out / f"f-{i:04d}.png") for i in range(start, end)]

        done = 0
        for i, path in targets:
            if not args.no_skip and path.exists():
                continue
            page.evaluate(
                "t => { window.seek(t); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }",
                i / fps,
            )
            page.screenshot(path=str(path))
            done += 1
            if done % 50 == 0:
                print(f"  {done}/{len(targets)}", flush=True)

        browser.close()

    print(f"done frames={frames} fps={fps} total={total:.2f}s rendered={done}")
    if errors:
        print("JS errors:", errors[:5], file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
