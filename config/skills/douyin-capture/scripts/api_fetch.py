#!/usr/bin/env python3
"""第三方解析接口兜底。必须先取得用户对"链接外发"的同意（--allow-external）。"""
import argparse
import datetime
import json
import os
import re
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(os.path.dirname(HERE), "config.json")
MAX_SIZE = 500 * 1024 * 1024
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")


def first(d, *keys):
    for k in keys:
        v = d.get(k) if isinstance(d, dict) else None
        if v not in (None, "", [], {}):
            return v
    return None


def extract_link(text):
    m = re.search(r"https?://[^\s]+", text or "", re.I)
    return m.group(0) if m else None


def normalize(data):
    d = data.get("data") if isinstance(data.get("data"), dict) else data
    stats = first(d, "stats", "statistics") or {}
    author = first(d, "author", "user") or {}
    if isinstance(author, str):
        author = {"nickname": author}
    return {
        "video_id": str(first(d, "video_id", "aweme_id", "work_id", "id") or ""),
        "desc": first(d, "desc", "title", "caption") or "",
        "author": {
            "nickname": first(author, "nickname", "name", "author"),
            "unique_id": first(author, "unique_id", "author_id", "id"),
        },
        "statistics": {k: stats.get(k) for k in (
            "digg_count", "comment_count", "collect_count", "share_count", "play_count")}
            if isinstance(stats, dict) else {},
        "cover_url": first(d, "cover_url", "cover"),
        "video_url": first(d, "video_url", "source_video_url", "url", "play_addr", "play_url"),
        "images": first(d, "image_list", "images", "imgUrls") or [],
        "captured_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }


def download(url, dest, referer=None):
    headers = {"User-Agent": UA}
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=40) as resp:
        length = resp.headers.get("Content-Length")
        if length and int(length) > MAX_SIZE:
            raise RuntimeError("文件超过 500MB 上限")
        data = resp.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        raise RuntimeError("文件超过 500MB 上限")
    with open(dest, "wb") as f:
        f.write(data)
    return len(data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("link")
    ap.add_argument("--out", required=True)
    ap.add_argument("--allow-external", action="store_true",
                    help="必须显式给出：确认用户已知情同意把链接发给第三方")
    args = ap.parse_args()

    if not args.allow_external:
        print(json.dumps({"status": "blocked", "code": 6,
                          "message": "未获外发同意，不发送请求"}, ensure_ascii=False))
        return 6
    if not os.path.exists(CONFIG):
        print(json.dumps({"status": "error", "code": 7,
                          "message": "缺少 config.json（参考 config.example.json）"}, ensure_ascii=False))
        return 7
    cfg = json.load(open(CONFIG, encoding="utf-8"))
    api = cfg.get("api") or {}
    base = (api.get("api_base") or "").rstrip("/")
    endpoint = api.get("endpoint") or "/api/parse"
    key = api.get("api_key") or ""
    if not base or not key:
        print(json.dumps({"status": "error", "code": 7, "message": "API 配置不完整"}, ensure_ascii=False))
        return 7
    link = extract_link(args.link)
    if not link:
        print(json.dumps({"status": "error", "code": 5, "message": "没找到链接"}, ensure_ascii=False))
        return 5

    payload = {"text": link, "url": link}
    req = urllib.request.Request(
        base + endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-API-Key": key, "User-Agent": UA},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print(json.dumps({"status": "error", "code": 1, "message": "接口调用失败: %s" % type(e).__name__},
                         ensure_ascii=False))
        return 1
    if raw.get("code") not in (0, 200, None) or raw.get("succ") is False:
        print(json.dumps({"status": "error", "code": 1,
                          "message": "接口返回失败: code=%s" % raw.get("code")}, ensure_ascii=False))
        return 1

    info = normalize(raw)
    vid = info["video_id"] or "unknown"
    outdir = os.path.join(os.path.abspath(args.out), vid)
    os.makedirs(outdir, exist_ok=True)
    files = []
    with open(os.path.join(outdir, "info.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, ensure_ascii=False, indent=2)
    files.append("info.json")
    with open(os.path.join(outdir, "source.txt"), "w", encoding="utf-8") as f:
        f.write(link + "\n")
    files.append("source.txt")

    if info.get("video_url"):
        try:
            download(info["video_url"], os.path.join(outdir, "video.mp4"),
                     api.get("download_referer"))
            files.append("video.mp4")
        except Exception as e:
            print(json.dumps({"status": "error", "code": 1,
                              "message": "视频下载失败: %s" % type(e).__name__}, ensure_ascii=False))
            return 1
    elif info.get("images"):
        idir = os.path.join(outdir, "images")
        os.makedirs(idir, exist_ok=True)
        for i, img in enumerate(info["images"]):
            u = img if isinstance(img, str) else (img.get("url") or "")
            if not u:
                continue
            try:
                download(u, os.path.join(idir, "%02d.jpg" % (i + 1)), api.get("download_referer"))
            except Exception:
                pass
        files.append("images/")

    print(json.dumps({"status": "ok", "video_id": vid, "output_dir": outdir,
                      "files": files, "metadata": info}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
