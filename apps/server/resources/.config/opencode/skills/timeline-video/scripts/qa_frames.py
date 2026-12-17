#!/usr/bin/env python3
"""统计帧序列的亮度与对比度，标出黑场、空白和死尾巴。

用法:
  python3 qa_frames.py <frames_dir> [--step 10]

输出每帧的均值/标准差:
  mean  平均亮度（0~255）
  std   对比度，接近 0 表示画面几乎空白
最后给出最后一个「有内容」帧的位置，用来发现结尾黑场过长。
"""
import argparse
from pathlib import Path

from PIL import Image


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("frames")
    ap.add_argument("--step", type=int, default=10)
    args = ap.parse_args()

    files = sorted(Path(args.frames).glob("f-*.png"))
    if not files:
        print("no frames")
        return 1

    last = -1
    for i, f in enumerate(files):
        if i % args.step:
            continue
        im = Image.open(f).convert("L").resize((192, 108))
        px = list(im.getdata())
        mean = sum(px) / len(px)
        std = (sum((v - mean) ** 2 for v in px) / len(px)) ** 0.5
        flag = " BLACK" if mean < 10 and std < 3 else (" WHITE" if mean > 245 and std < 3 else "")
        if not flag:
            last = i
        print(f"{f.name} mean={mean:6.1f} std={std:6.1f}{flag}")

    dead = len(files) - 1 - last
    print(f"\nframes={len(files)} last_content={last} dead_tail={dead}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
