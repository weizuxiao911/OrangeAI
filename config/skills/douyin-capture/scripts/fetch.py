#!/usr/bin/env python3
"""主抓取工具：Playwright 打开页面 → 拦截 aweme/detail → 下载 → 落盘。

成功 stdout 输出一行 JSON。不打印 Cookie、不记录 headers。
"""
import argparse
import datetime
import json
import os
import re
import sys
import time
import urllib.request

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
]
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
REFERER = "https://www.douyin.com/"
MAX_SIZE = 500 * 1024 * 1024


def find_browser():
    for path in CHROME_CANDIDATES:
        if os.path.exists(path):
            return path
    root = os.path.expanduser("~/.cache/ms-playwright")
    if os.path.isdir(root):
        for name in sorted(os.listdir(root)):
            if name.startswith("chromium"):
                for rel in ("chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"):
                    exe = os.path.join(root, name, rel)
                    if os.path.exists(exe):
                        return exe
    return None


def extract_link(text):
    for pattern in (
        r"https?://v\.douyin\.com/[A-Za-z0-9_\-]+/?",
        r"https?://(?:www\.)?douyin\.com/video/\d+",
        r"https?://(?:www\.)?iesdouyin\.com/share/video/\d+/?",
        r"https?://dy\.tt/[A-Za-z0-9_\-]+/?",
    ):
        m = re.search(pattern, text or "", re.I)
        if m:
            return m.group(0)
    return None


def download(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": REFERER})
    with urllib.request.urlopen(req, timeout=40) as resp:
        length = resp.headers.get("Content-Length")
        if length and int(length) > MAX_SIZE:
            raise RuntimeError("文件超过 %dMB 上限" % (MAX_SIZE // 1024 // 1024))
        data = resp.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        raise RuntimeError("文件超过 %dMB 上限" % (MAX_SIZE // 1024 // 1024))
    with open(dest, "wb") as f:
        f.write(data)
    return len(data)


def pick_video_url(video):
    urls = (video.get("play_addr") or {}).get("url_list") or []
    clean = [u for u in urls if u and "playwm" not in u]
    return clean[0] if clean else (urls[0] if urls else None)


def build_info(detail, source_url):
    v = detail.get("video") or {}
    a = detail.get("author") or {}
    st = detail.get("statistics") or {}
    covers = (v.get("cover") or {}).get("url_list") or (v.get("origin_cover") or {}).get("url_list") or []
    return {
        "video_id": str(detail.get("aweme_id") or ""),
        "desc": detail.get("desc") or "",
        "author": {
            "nickname": a.get("nickname"),
            "unique_id": a.get("unique_id"),
            "avatar": ((a.get("avatar_thumb") or {}).get("url_list") or [None])[0],
            "signature": a.get("signature"),
        },
        "statistics": {k: st.get(k) for k in (
            "digg_count", "comment_count", "collect_count", "share_count", "play_count")},
        "create_time": detail.get("create_time"),
        "create_time_str": (datetime.datetime.fromtimestamp(detail["create_time"]).strftime("%Y-%m-%d %H:%M:%S")
                            if detail.get("create_time") else None),
        "duration_ms": v.get("duration"),
        "width": v.get("width"),
        "height": v.get("height"),
        "cover_url": covers[0] if covers else None,
        "music_title": (detail.get("music") or {}).get("title"),
        "source_url": source_url,
        "captured_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("link", help="抖音链接或整段分享口令")
    ap.add_argument("--out", required=True, help="工作区输出目录，如 <workspace>/douyin")
    ap.add_argument("--wait", type=int, default=15, help="等待 detail 响应最长秒数")
    args = ap.parse_args()

    url = extract_link(args.link)
    if not url:
        print(json.dumps({"status": "error", "code": 5, "message": "文本里没找到抖音链接"}, ensure_ascii=False))
        return 5

    browser_path = find_browser()
    if not browser_path:
        print(json.dumps({"status": "error", "code": 2, "message": "浏览器缺失"}, ensure_ascii=False))
        return 2
    try:
        import playwright.sync_api as pw
    except Exception:
        print(json.dumps({"status": "error", "code": 2, "message": "playwright 缺失"}, ensure_ascii=False))
        return 2

    detail = {}
    page_title = ""
    final_url = ""

    def on_response(resp):
        if "/aweme/v1/web/aweme/detail/" in resp.url and not detail:
            try:
                d = resp.json()
                if d.get("aweme_detail"):
                    detail.update(d["aweme_detail"])
            except Exception:
                pass

    with pw.sync_playwright() as p:
        browser = p.chromium.launch(executable_path=browser_path, headless=True)
        ctx = browser.new_context(user_agent=UA, viewport={"width": 1280, "height": 800})
        page = ctx.new_page()
        page.on("response", on_response)
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
        except Exception as e:
            browser.close()
            print(json.dumps({"status": "error", "code": 1, "message": "页面打开失败: %s" % type(e).__name__},
                             ensure_ascii=False))
            return 1
        for _ in range(max(1, args.wait * 2)):
            if detail:
                break
            page.wait_for_timeout(500)
        page_title = page.title() or ""
        final_url = page.url
        browser.close()

    if not detail:
        risky = any(k in page_title for k in ("验证", "captcha", "verify"))
        code = 3 if risky else 4
        msg = ("触发风控/验证码，需用户手动完成后重试" if risky
               else "页面结构可能已变化，未能获取视频数据")
        print(json.dumps({"status": "blocked", "code": code, "message": msg}, ensure_ascii=False))
        return code

    info = build_info(detail, url)
    vid = info["video_id"] or "unknown"
    outdir = os.path.join(os.path.abspath(args.out), vid)
    os.makedirs(outdir, exist_ok=True)
    files = []

    with open(os.path.join(outdir, "info.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, ensure_ascii=False, indent=2)
    files.append("info.json")

    with open(os.path.join(outdir, "source.txt"), "w", encoding="utf-8") as f:
        f.write(url + "\n")
    files.append("source.txt")

    with open(os.path.join(outdir, "caption.md"), "w", encoding="utf-8") as f:
        f.write("# %s\n\n%s\n" % (info["desc"][:60] if info["desc"] else vid, info["desc"]))
    files.append("caption.md")

    video = detail.get("video") or {}
    images = detail.get("images") or []
    media = pick_video_url(video)
    if media:
        try:
            size = download(media, os.path.join(outdir, "video.mp4"))
            files.append("video.mp4")
            media_type = "video"
        except Exception as e:
            print(json.dumps({"status": "error", "code": 1, "message": "下载失败: %s" % type(e).__name__},
                             ensure_ascii=False))
            return 1
    elif images:
        media_type = "images"
        idir = os.path.join(outdir, "images")
        os.makedirs(idir, exist_ok=True)
        count = 0
        for i, img in enumerate(images):
            urls = img.get("url_list") or []
            if not urls:
                continue
            ext = ".webp" if ".webp" in urls[0] else ".jpg"
            try:
                download(urls[0], os.path.join(idir, "%02d%s" % (i + 1, ext)))
                count += 1
            except Exception:
                pass
        if count:
            files.append("images/")
    else:
        media_type = "empty"

    print(json.dumps({
        "status": "ok",
        "video_id": vid,
        "media_type": media_type,
        "output_dir": outdir,
        "files": files,
        "metadata": info,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
