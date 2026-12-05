#!/usr/bin/env python3
"""
吉祥物生图去背：提取橙色主体（含绿叶）的轮廓，轮廓外全透明。

关键：白碗、黑五官在橙色主体内部，必须保留；黑/蓝/白背景和贴纸白边在主体外部，删除。
做法：用高饱和橙/绿像素生成主体种子 → 闭运算连成片 → 取最大外轮廓 → 填充成完整掩码。
这样轮廓内的白碗/黑五官自然保留，轮廓外的背景/白边全删。

用法：python3 mascot_cutout.py <input> <output> [--size 200]
"""
import argparse
import numpy as np
import cv2
from PIL import Image


def cutout(src, dst, size=200):
    a = np.array(Image.open(src).convert("RGB"))
    h, w = a.shape[:2]
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    hue, sat, val = hsv[:, :, 0].astype(int), hsv[:, :, 1].astype(int), hsv[:, :, 2].astype(int)

    # 橙色主体 + 绿叶种子（高饱和），排除背景色（无论白/黑/蓝）
    seed = ((sat > 70) & ((hue < 40) | ((hue > 40) & (hue < 95)))).astype(np.uint8) * 255
    # 闭运算把分散的橙色块连成完整主体
    k = max(9, int(min(h, w) * 0.03))
    seed = cv2.morphologyEx(seed, cv2.MORPH_CLOSE, np.ones((k, k), np.uint8))
    # 取最大外轮廓并填充（轮廓内包含白碗/黑五官，全部保留）
    contours, _ = cv2.findContours(seed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise ValueError("no subject found")
    main = max(contours, key=cv2.contourArea)
    mask = np.zeros((h, w), np.uint8)
    cv2.drawContours(mask, [main], -1, 255, -1)

    alpha = cv2.GaussianBlur(mask, (3, 3), 0)
    rgba = np.dstack([a, alpha])

    ys, xs = np.where(mask > 0)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    pad = int((x1 - x0) * 0.05)
    crop = rgba[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad]
    im = Image.fromarray(crop, "RGBA")
    im.thumbnail((size, size), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(im, ((size - im.width) // 2, (size - im.height) // 2))
    canvas.save(dst)
    return canvas.size


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--size", type=int, default=200)
    args = ap.parse_args()
    print(f"written {args.dst} ({cutout(args.src, args.dst, args.size)})")
