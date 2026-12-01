#!/usr/bin/env python3
"""口播文案（ASR）。未配置时退出码 2，按 SOP 引导用户选择，不擅自安装或外发。"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(os.path.dirname(HERE), "config.json")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("info_json", help="上一步生成的 info.json")
    ap.add_argument("--out", required=True, help="输出目录（<out>/<video_id>）")
    ap.add_argument("--allow-external", action="store_true", help="同意音频外发给第三方 ASR")
    args = ap.parse_args()

    info = json.load(open(args.info_json, encoding="utf-8"))
    info_dir = os.path.dirname(os.path.abspath(args.info_json))
    video = os.path.join(info_dir, "video.mp4")
    if not os.path.exists(video):
        print(json.dumps({"status": "error", "code": 1, "message": "找不到 video.mp4"}, ensure_ascii=False))
        return 1

    cfg = json.load(open(CONFIG, encoding="utf-8")) if os.path.exists(CONFIG) else {}
    asr = cfg.get("asr") or {}
    if not (asr.get("api_base") and asr.get("api_key")):
        print(json.dumps({
            "status": "blocked", "code": 2,
            "message": "口播 ASR 未配置：选 ① 本地模型 ② 提供 ASR 接口+Key ③ 只要作者文案",
        }, ensure_ascii=False))
        return 2
    if not args.allow_external:
        print(json.dumps({"status": "blocked", "code": 6,
                          "message": "未获外发同意，不发送音频"}, ensure_ascii=False))
        return 6

    audio = os.path.join(args.out, "audio.m4a")
    try:
        subprocess.run(["ffmpeg", "-y", "-i", video, "-vn", "-acodec", "copy", audio],
                       check=True, capture_output=True, timeout=180)
    except Exception as e:
        print(json.dumps({"status": "error", "code": 1,
                          "message": "音频提取失败: %s" % type(e).__name__}, ensure_ascii=False))
        return 1

    req = urllib.request.Request(
        asr["api_base"].rstrip("/") + (asr.get("endpoint") or ""),
        data=open(audio, "rb").read(),
        headers={"Authorization": "Bearer " + asr["api_key"], "Content-Type": "audio/m4a"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print(json.dumps({"status": "error", "code": 1,
                          "message": "ASR 调用失败: %s" % type(e).__name__}, ensure_ascii=False))
        return 1

    text = (raw.get("text") or raw.get("data", {}).get("text")
            or raw.get("transcript") or "")
    if not text:
        print(json.dumps({"status": "error", "code": 1, "message": "ASR 返回空文本"}, ensure_ascii=False))
        return 1
    md = os.path.join(args.out, "caption.md")
    existing = open(md, encoding="utf-8").read() if os.path.exists(md) else ""
    with open(md, "w", encoding="utf-8") as f:
        f.write(existing + "\n\n## 口播文案\n\n" + text + "\n")
    os.remove(audio)
    print(json.dumps({"status": "ok", "out": md, "chars": len(text)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
