#!/usr/bin/env python3
"""从分享文本中提取抖音链接与视频 ID。只做提取，不发起网络请求。"""
import json
import re
import sys

PATTERNS = [
    r"https?://v\.douyin\.com/[A-Za-z0-9_\-]+/?",
    r"https?://(?:www\.)?douyin\.com/video/\d+",
    r"https?://(?:www\.)?iesdouyin\.com/share/video/\d+/?",
    r"https?://dy\.tt/[A-Za-z0-9_\-]+/?",
]


def extract(text):
    for pattern in PATTERNS:
        m = re.search(pattern, text or "", re.I)
        if m:
            url = m.group(0)
            idm = re.search(r"/(?:video|share/video)/(\d+)", url)
            return {"url": url, "video_id": idm.group(1) if idm else None}
    return {"url": None, "video_id": None}


def main():
    text = sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read()
    result = extract(text)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["url"] else 5


if __name__ == "__main__":
    raise SystemExit(main())
