#!/usr/bin/env python3
"""程序化生成橙子 AI 图标：app icon (.icns) + 菜单栏托盘模板 PNG。

不依赖图像生成模型，纯 Pillow 绘制，可重复执行、结果确定。
"""

import os
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:
    sys.exit("需要 Pillow：pip3 install pillow")

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ICONSET = ASSETS / "app.iconset"
SIZES = [16, 32, 64, 128, 256, 512, 1024]


def rounded_rect(draw, box, radius, fill):
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def draw_orange(size: int, template: bool = False, scale: float = 1.0) -> Image.Image:
    """画一个橙子：橙色果身 + 顶部绿叶 + 高光。template 模式输出纯黑白+透明。"""
    SS = 4  # 超采样抗锯齿
    canvas = size * SS
    img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if template:
        # 菜单栏模板：单色（黑），系统按深浅色自动反相
        body = (0, 0, 0, 255)
        leaf = (0, 0, 0, 255)
        hi = None
        pad = int(canvas * 0.10)
    else:
        # 品牌配色：暖橙渐变底 + 橙子
        pad = int(canvas * 0.06)
        bg = (int(canvas * 0.04), int(canvas * 0.04), int(canvas * 0.96), int(canvas * 0.96))
        r = int(canvas * 0.22)
        rounded_rect(d, bg, r, (255, 247, 237, 255))
        body = (255, 149, 42, 255)
        leaf = (60, 170, 90, 255)
        hi = (255, 220, 170, 210)

    # 橙子主体
    cx = cy = canvas // 2
    radius = int(canvas * 0.30 * scale)
    d.ellipse([cx - radius, cy - radius + int(canvas * 0.03),
               cx + radius, cy + radius + int(canvas * 0.03)], fill=body)

    # 高光
    if hi:
        hr = int(radius * 0.42)
        hx = cx - int(radius * 0.38)
        hy = cy - int(radius * 0.40)
        d.ellipse([hx - hr // 2, hy - hr // 2, hx + hr // 2, hy + hr // 2], fill=hi)

    # 顶部绿叶
    leaf_w = int(radius * 0.9)
    leaf_h = int(radius * 0.5)
    top = cy - radius - int(canvas * 0.02)
    d.ellipse([cx - leaf_w // 2, top - leaf_h // 2,
               cx + leaf_w // 6, top + leaf_h // 2], fill=leaf)
    # 叶柄
    d.line([cx, top + leaf_h // 4, cx + int(radius * 0.05), cy - radius + int(canvas * 0.05)],
           fill=(120, 80, 30, 255) if not template else leaf, width=max(2, canvas // 128))

    return img.resize((size, size), Image.LANCZOS)


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    ICONSET.mkdir(parents=True, exist_ok=True)

    # 应用图标 iconset
    for s in SIZES:
        draw_orange(s).save(ICONSET / f"icon_{s}x{s}.png")
    # 2x 变体：icon_<n>x<n>@2x.png 表示 (2n)x(2n)
    for n in [16, 32, 128, 256, 512]:
        img = draw_orange(n * 2)
        img.save(ICONSET / f"icon_{n}x{n}@2x.png")

    # 托盘模板（单色，22pt 足够，给 @2x 一份）
    draw_orange(22, template=True).save(ASSETS / "trayTemplate.png")
    draw_orange(44, template=True).save(ASSETS / "trayTemplate@2x.png")

    # 预览大图
    draw_orange(512).save(ASSETS / "app-icon-preview.png")
    print(f"生成完成：{ICONSET} + trayTemplate.png")


if __name__ == "__main__":
    main()
