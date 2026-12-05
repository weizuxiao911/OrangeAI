#!/usr/bin/env python3
"""
从下载目录 1536×1536 原图恢复吉祥物透明 PNG，补回被误删的「白色内容」。

核心：橙色主体（含绿叶）+ 指定的白色内容连通域（气泡/碗/问号）= 前景；其余背景全透明。
白色内容用「严格白连通域」自动识别，按面积和中心位置筛选，避免把背景当白内容。

用法：python3 mascot_recover.py <原图> <输出> --white-box X0 Y0 X1 Y1 [更多box...] [--size 200x150]
  --white-box 用 0~1 比例坐标圈定要保留的白色内容区域（可多个）
"""
import argparse
import numpy as np
import cv2
from PIL import Image


def recover(src, dst, white_boxes, size=(200, 150)):
    a = np.array(Image.open(src).convert("RGB"))
    h, w = a.shape[:2]
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    hue, sat = hsv[:, :, 0].astype(int), hsv[:, :, 1].astype(int)

    # 1) 橙色主体 + 绿叶（绿收紧：sat>100 排除浅绿渐变背景；橙 sat>60）
    is_orange = (sat > 60) & (hue < 40)
    is_leaf = (sat > 100) & (hue > 40) & (hue < 95)
    subject = (is_orange | is_leaf).astype(np.uint8) * 255
    k = max(9, int(min(h, w) * 0.02))
    subject = cv2.morphologyEx(subject, cv2.MORPH_CLOSE, np.ones((k, k), np.uint8))
    cs, _ = cv2.findContours(subject, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    mask = np.zeros((h, w), np.uint8)
    if cs:
        cv2.drawContours(mask, [max(cs, key=cv2.contourArea)], -1, 255, -1)

    # 2) 白色内容：严格白连通域，落在指定 box 内的保留
    mx, mn = a.max(2).astype(int), a.min(2).astype(int)
    white = ((mn > 240) & ((mx - mn) < 16)).astype(np.uint8) * 255
    n, lab, stats, cent = cv2.connectedComponentsWithStats(white, 8)
    for x0, y0, x1, y1 in white_boxes:
        bx0, by0, bx1, by1 = int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)
        for i in range(1, n):
            area = stats[i, cv2.CC_STAT_AREA]
            cx, cy = cent[i]
            if area > 400 and bx0 <= cx <= bx1 and by0 <= cy <= by1:
                mask[lab == i] = 255

    alpha = cv2.GaussianBlur(mask, (5, 5), 0)
    rgba = np.dstack([a, alpha])
    ys, xs = np.where(mask > 0)
    ax0, ax1, ay0, ay1 = xs.min(), xs.max(), ys.min(), ys.max()
    pad = int((ax1 - ax0) * 0.02)
    crop = rgba[max(0, ay0 - pad):ay1 + pad, max(0, ax0 - pad):ax1 + pad]
    im = Image.fromarray(crop, "RGBA")
    im.thumbnail(size, Image.LANCZOS)
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    canvas.paste(im, ((size[0] - im.width) // 2, (size[1] - im.height) // 2))
    canvas.save(dst)
    return canvas.size


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--white-box", type=float, nargs=4, action="append", required=True,
                    metavar=("X0", "Y0", "X1", "Y1"))
    ap.add_argument("--size", type=int, nargs=2, default=[200, 150])
    args = ap.parse_args()
    print(f"written {args.dst} ({recover(args.src, args.dst, args.white_box, tuple(args.size))})")
