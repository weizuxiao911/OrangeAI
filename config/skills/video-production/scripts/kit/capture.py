#!/usr/bin/env python3
"""官方素材抓取：按 manifest 用本机 Chrome 截产品页，产出 assets/*.png。

manifest.json:
  [{"name": "feishu-doc", "url": "https://www.feishu.cn/product/docs", "scroll": 700, "wait": 3500},
   {"name": "opencode", "url": "https://opencode.ai/", "scroll": 0}]

用法：python3 capture.py --manifest assets/manifest.json --out assets [--width 1440 --height 900 --scale 2]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out", default="assets")
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--scale", type=int, default=2)
    ap.add_argument("--locale", default="zh-CN")
    a = ap.parse_args()

    items = json.loads(Path(a.manifest).read_text(encoding="utf-8"))
    out = Path(a.out).resolve()
    out.mkdir(parents=True, exist_ok=True)

    ok, fail = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", args=["--hide-scrollbars"])
        ctx = browser.new_context(viewport={"width": a.width, "height": a.height}, device_scale_factor=a.scale,
                                  locale=a.locale, user_agent=UA)
        for it in items:
            page = ctx.new_page()
            try:
                page.goto(it["url"], wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(it.get("wait", 3500))
                if it.get("scroll"):
                    page.mouse.wheel(0, it["scroll"])
                    page.wait_for_timeout(it.get("scroll_wait", 2200))
                path = out / f'{it["name"]}.png'
                page.screenshot(path=str(path))
                ok.append(str(path))
                print(f"ok   {it['name']}\t{page.title()[:40]}")
            except Exception as e:  # 页面改版/风控都要如实报
                fail.append({"name": it.get("name"), "error": f"{type(e).__name__}: {e}"[:160]})
                print(f"fail {it.get('name')}\t{str(e)[:120]}")
            finally:
                page.close()
        browser.close()

    print(json.dumps({"ok": len(ok), "fail": fail}, ensure_ascii=False))
    return 0 if not fail else 5


if __name__ == "__main__":
    sys.exit(main())
