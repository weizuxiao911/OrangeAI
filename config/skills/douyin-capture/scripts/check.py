#!/usr/bin/env python3
"""探测运行环境，只检查不安装。输出一行 JSON。"""
import json
import os
import shutil
import sys

CHROME_MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
CHROME_LINUX = "/usr/bin/google-chrome"


def find_browser():
    for path in (CHROME_MAC, CHROME_LINUX):
        if os.path.exists(path):
            return path
    home = os.path.expanduser("~")
    root = os.path.join(home, ".cache", "ms-playwright")
    if os.path.isdir(root):
        for name in sorted(os.listdir(root)):
            if name.startswith("chromium"):
                exe = os.path.join(root, name, "chrome-linux", "chrome")
                if os.path.exists(exe):
                    return exe
    return None


def main():
    missing = []
    details = {}
    try:
        import playwright  # noqa: F401
        details["playwright"] = getattr(playwright, "__version__", "installed")
    except Exception:
        missing.append("playwright (Python 包)")

    browser = find_browser()
    details["browser"] = browser or None
    if not browser:
        missing.append("浏览器 (系统 Chrome 或 Playwright chromium)")

    details["ffmpeg"] = shutil.which("ffmpeg") or None
    details["chinese_asr"] = "需另行配置"  # 口播文案走独立分支，不阻塞主路径

    ready = len(missing) == 0
    if ready:
        next_action = "可直接执行 fetch"
    else:
        next_action = "运行 bootstrap（需先取得用户同意）"
    print(json.dumps({
        "ready": ready,
        "missing": missing,
        "next_action": next_action,
        "details": details,
    }, ensure_ascii=False))
    return 0 if ready else 2


if __name__ == "__main__":
    raise SystemExit(main())
