"""橙子AI 宣传片渲染库：主题、相机、基础绘制与 UI 组件。"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1920, 1080

# ---------------- 主题 ----------------
BG = (247, 242, 234)
CARD = (255, 253, 250)
CARD_SOFT = (252, 248, 242)
INK = (47, 42, 38)
MUTED = (107, 97, 88)
FAINT = (158, 147, 139)
LINE = (226, 216, 203)
ACCENT = (224, 119, 30)
ACCENT_L = (243, 158, 84)
ACCENT_SOFT = (250, 232, 214)
DARK = (18, 14, 11)
DARK2 = (30, 24, 19)
GREEN = (56, 142, 96)
RED = (198, 74, 60)
BLUE = (72, 108, 178)

FONT_DIR = os.path.expanduser("~/Library/Fonts")
FONTS = {
    "light": os.path.join(FONT_DIR, "NotoSansCJKsc-Light.otf"),
    "regular": os.path.join(FONT_DIR, "NotoSansCJKsc-Regular.otf"),
    "medium": os.path.join(FONT_DIR, "NotoSansCJKsc-Medium.otf"),
    "bold": os.path.join(FONT_DIR, "NotoSansCJKsc-Bold.otf"),
    "black": os.path.join(FONT_DIR, "NotoSansCJKsc-Black.otf"),
    "mono": "/System/Library/Fonts/Menlo.ttc",
    "serif": "/System/Library/Fonts/Songti.ttc",
}

_font_cache = {}


def F(size, weight="regular"):
    size = max(6, int(round(size)))
    key = (size, weight)
    if key not in _font_cache:
        if weight == "serif":
            _font_cache[key] = ImageFont.truetype(FONTS["serif"], size, index=1)
        else:
            _font_cache[key] = ImageFont.truetype(FONTS[weight], size)
    return _font_cache[key]


# ---------------- 缓动 ----------------
def clamp(v, a=0.0, b=1.0):
    return a if v < a else b if v > b else v


def eo(t):
    t = clamp(t)
    return 1 - (1 - t) ** 3


def eio(t):
    t = clamp(t)
    return 4 * t * t * t if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def eo5(t):
    t = clamp(t)
    return 1 - (1 - t) ** 5


def spring(t, freq=9.0, damp=7.0):
    t = clamp(t)
    if t >= 1:
        return 1.0
    return 1 - math.exp(-damp * t) * math.cos(freq * t)


def lerp(a, b, t):
    return a + (b - a) * t


def seg(t, t0, t1):
    """t 在 [t0,t1] 内的归一化进度。"""
    if t1 <= t0:
        return 1.0 if t >= t1 else 0.0
    return clamp((t - t0) / (t1 - t0))


# ---------------- 相机 ----------------
class Cam:
    def __init__(self, scale=1.0, cx=W / 2.0, cy=H / 2.0):
        self.scale = scale
        self.cx = cx
        self.cy = cy

    def p(self, x, y):
        return ((x - self.cx) * self.scale + W / 2.0, (y - self.cy) * self.scale + H / 2.0)

    def box(self, x0, y0, x1, y1):
        return (self.p(x0, y0) + self.p(x1, y1))

    def s(self, v):
        return v * self.scale


def cam_at(keys, t):
    """keys: [(time, scale, cx, cy)]，线性缓动插值。"""
    if t <= keys[0][0]:
        return Cam(keys[0][1], keys[0][2], keys[0][3])
    for i in range(len(keys) - 1):
        t0, s0, x0, y0 = keys[i]
        t1, s1, x1, y1 = keys[i + 1]
        if t0 <= t <= t1:
            k = eio((t - t0) / (t1 - t0))
            return Cam(lerp(s0, s1, k), lerp(x0, x1, k), lerp(y0, y1, k))
    k = keys[-1]
    return Cam(k[1], k[2], k[3])


# ---------------- 背景 ----------------
_bg_cache = {}


def _radial(w, h, cx, cy, rx, ry, strength):
    ys, xs = np.mgrid[0:h, 0:w]
    d = ((xs - cx) / rx) ** 2 + ((ys - cy) / ry) ** 2
    g = np.exp(-d * 2.2)
    return (g * strength).astype(np.float32)


def bg(kind="light"):
    if kind in _bg_cache:
        return _bg_cache[kind]
    if kind == "light":
        base = np.zeros((H, W, 3), np.float32)
        base[:, :] = (247, 240, 230)
        g1 = _radial(W, H, W * 0.12, -H * 0.05, W * 0.62, H * 0.55, 0.10)
        g2 = _radial(W, H, W * 0.95, H * 1.05, W * 0.55, H * 0.6, 0.07)
        tint = np.array([255, 190, 120], np.float32)
        base += g1[..., None] * tint + g2[..., None] * tint * 0.7
        # 冷调补光，避免整片发黄
        g3 = _radial(W, H, W * 0.8, H * 0.05, W * 0.5, H * 0.4, 0.05)
        base += g3[..., None] * np.array([200, 215, 240], np.float32)
        img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    else:
        base = np.zeros((H, W, 3), np.float32)
        base[:, :] = (16, 13, 10)
        g1 = _radial(W, H, W * 0.28, H * 0.18, W * 0.55, H * 0.5, 0.55)
        g2 = _radial(W, H, W * 0.85, H * 0.9, W * 0.5, H * 0.5, 0.35)
        tint = np.array([120, 62, 24], np.float32)
        base += g1[..., None] * tint + g2[..., None] * tint * 0.8
        img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    _bg_cache[kind] = img
    return img.copy()


_vig_cache = {}


def vignette(strength=120, color=(40, 24, 10)):
    key = (strength, color)
    if key in _vig_cache:
        return _vig_cache[key]
    ys, xs = np.mgrid[0:H, 0:W]
    nx = (xs - W / 2) / (W / 2)
    ny = (ys - H / 2) / (H / 2)
    d = np.sqrt(nx ** 2 + ny ** 2) / 1.414
    a = np.clip((d - 0.42) / 0.58, 0, 1) ** 2 * strength
    layer = np.zeros((H, W, 4), np.uint8)
    layer[..., 0] = color[0]
    layer[..., 1] = color[1]
    layer[..., 2] = color[2]
    layer[..., 3] = a.astype(np.uint8)
    img = Image.fromarray(layer, "RGBA")
    _vig_cache[key] = img
    return img


# ---------------- 阴影面板 ----------------
_shadow_cache = {}


def _shadow_rgba(w, h, r, blur, color, alpha, spread):
    key = (w, h, r, blur, color, alpha, spread)
    if key in _shadow_cache:
        return _shadow_cache[key]
    pad = blur * 2 + spread
    size = (int(w + pad * 2), int(h + pad * 2))
    mask = Image.new("L", size, 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([pad - spread, pad - spread, pad + w + spread, pad + h + spread], r + spread, fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(blur))
    if alpha < 255:
        mask = mask.point(lambda v: int(v * alpha / 255))
    layer = Image.new("RGBA", size, color + (255,))
    layer.putalpha(mask)
    _shadow_cache[key] = (layer, pad)
    return _shadow_cache[key]


def shadow_box(img, cam, box, r=20, fill=CARD, shadow=(0.0, 16, 0.0), alpha=255, outline=None, ow=1):
    """以相机坐标绘制带柔和阴影的圆角面板。"""
    x0, y0, x1, y1 = box
    sx0, sy0 = cam.p(x0, y0)
    sx1, sy1 = cam.p(x1, y1)
    w = max(2, sx1 - sx0)
    h = max(2, sy1 - sy0)
    rr = cam.s(r)
    # shadow=(不透明度, 模糊, 垂直偏移)
    op, blur, dy = shadow
    if op > 0:
        layer, pad = _shadow_rgba(int(w), int(h), int(rr), int(max(2, cam.s(blur))), (92, 56, 22), int(op * 255), 0)
        img.alpha_composite(layer, (int(sx0 - pad), int(sy0 - pad + cam.s(dy))))
    if alpha < 255 and fill is not None:
        tmp = Image.new("RGBA", (int(w) + 4, int(h) + 4), (0, 0, 0, 0))
        d = ImageDraw.Draw(tmp)
        d.rounded_rectangle([2, 2, w + 2, h + 2], rr, fill=fill + (alpha,))
        img.alpha_composite(tmp, (int(sx0) - 2, int(sy0) - 2))
    else:
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([sx0, sy0, sx1, sy1], rr, fill=fill)
        if outline:
            d.rounded_rectangle([sx0, sy0, sx1, sy1], rr, outline=outline, width=ow)
    return (sx0, sy0, sx1, sy1)


# ---------------- 文字 ----------------
def text(img, cam, xy, s, size, color=INK, weight="regular", anchor="lt", alpha=255, spacing=0):
    if alpha < 250:
        return _text_blend(img, cam, xy, s, size, color, weight, anchor, alpha, spacing)
    if not s:
        return
    x, y = cam.p(*xy)
    fs = cam.s(size)
    if fs < 5:
        return
    f = F(fs, weight)
    d = ImageDraw.Draw(img)
    col = (color[0], color[1], color[2], alpha) if len(color) == 3 else color
    if spacing == 0:
        d.text((x, y), s, font=f, fill=col, anchor=anchor)
    else:
        total = sum(f.getlength(ch) + spacing * fs / size for ch in s)
        cx = x if anchor[0] == "l" else x - total if anchor[0] == "r" else x - total / 2
        for ch in s:
            d.text((cx, y), ch, font=f, fill=col, anchor="l" + anchor[1])
            cx += f.getlength(ch) + spacing * fs / size


def _text_blend(img, cam, xy, s, size, color, weight, anchor, alpha, spacing):
    x, y = cam.p(*xy)
    fs = cam.s(size)
    if fs < 5 or not s:
        return
    f = F(fs, weight)
    tw = f.getlength(s) + spacing * fs / size * max(0, len(s) - 1)
    asc, desc = f.getmetrics()
    th = asc + desc
    ha, va = anchor[0], anchor[1]
    left = x if ha == "l" else (x - tw / 2 if ha == "m" else x - tw)
    if va == "t":
        top = y
    elif va == "m":
        top = y - th / 2
    elif va == "s":
        top = y - asc
    else:
        top = y - th
    pad = 6
    w = tw + pad * 2 + 2
    h = th + pad * 2 + 2
    layer = Image.new("RGBA", (max(1, int(w)), max(1, int(h))), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    if spacing == 0:
        d.text((pad, pad), s, font=f, fill=color + (int(alpha),))
    else:
        cx = pad
        for ch in s:
            d.text((cx, pad), ch, font=f, fill=color + (int(alpha),))
            cx += f.getlength(ch) + spacing * fs / size
    img.alpha_composite(layer, (int(left - pad), int(top - pad)))


def wrap(s, font, maxw):
    lines, cur = [], ""
    for ch in s:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        if font.getlength(cur + ch) <= maxw:
            cur += ch
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


def chip(img, cam, xy, label, size=15, fg=ACCENT, bgc=ACCENT_SOFT, padx=12, pady=7, r=9, weight="medium"):
    f = F(cam.s(size), weight)
    w = f.getlength(label) + cam.s(padx) * 2
    h = cam.s(size) * 1.55 + cam.s(pady)
    x, y = cam.p(*xy)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([x, y, x + w, y + h], cam.s(r), fill=bgc + (255,) if len(bgc) == 3 else bgc)
    d.text((x + cam.s(padx), y + h / 2), label, font=f, fill=fg, anchor="lm")
    return (xy[0], xy[1], xy[0] + w / cam.scale, xy[1] + h / cam.scale)


def rule(img, cam, x0, y0, x1, y1, color=LINE, width=1, alpha=255):
    p0 = cam.p(x0, y0)
    p1 = cam.p(x1, y1)
    d = ImageDraw.Draw(img)
    d.line([p0, p1], fill=color + (alpha,), width=max(1, int(cam.s(width))))


# ---------------- 图标 ----------------
def stroke(d, pts, color, w, close=False):
    d.line(pts + ([pts[0]] if close else []), fill=color, width=int(max(1, w)), joint="curve")


def icon(img, cam, name, x, y, size, color=INK, w=2.0):
    """在 (x,y) 处画 size×size 的线性图标。"""
    x0, y0 = cam.p(x, y)
    s = cam.s(size)
    d = ImageDraw.Draw(img)
    lw = cam.s(w)
    c = color + (255,) if len(color) == 3 else color
    r = s / 2.0
    if name == "doc":
        stroke(d, [(x0 + s * 0.18, y0), (x0 + s * 0.66, y0), (x0 + s * 0.84, y0 + s * 0.18), (x0 + s * 0.84, y0 + s),
                   (x0 + s * 0.18, y0 + s), (x0 + s * 0.18, y0)], c, lw, close=True)
        stroke(d, [(x0 + s * 0.66, y0), (x0 + s * 0.66, y0 + s * 0.2), (x0 + s * 0.84, y0 + s * 0.2)], c, lw)
        for i, yy in enumerate((0.44, 0.6, 0.76)):
            stroke(d, [(x0 + s * 0.32, y0 + s * yy), (x0 + s * (0.7 if i != 2 else 0.54), y0 + s * yy)], c, lw * 0.8)
    elif name == "table":
        d.rounded_rectangle([x0, y0 + s * 0.08, x0 + s, y0 + s * 0.92], max(1, s * 0.06), outline=c, width=int(lw))
        stroke(d, [(x0, y0 + s * 0.36), (x0 + s, y0 + s * 0.36)], c, lw * 0.8)
        stroke(d, [(x0, y0 + s * 0.64), (x0 + s, y0 + s * 0.64)], c, lw * 0.8)
        stroke(d, [(x0 + s * 0.36, y0 + s * 0.08), (x0 + s * 0.36, y0 + s * 0.92)], c, lw * 0.8)
    elif name == "slide":
        d.rounded_rectangle([x0, y0 + s * 0.1, x0 + s, y0 + s * 0.88], max(1, s * 0.06), outline=c, width=int(lw))
        stroke(d, [(x0 + s * 0.2, y0 + s * 0.58), (x0 + s * 0.42, y0 + s * 0.36), (x0 + s * 0.6, y0 + s * 0.56),
                   (x0 + s * 0.8, y0 + s * 0.3)], c, lw * 0.9)
        d.rectangle([x0 + s * 0.2, y0 + s * 0.7, x0 + s * 0.82, y0 + s * 0.78], fill=c)
    elif name == "terminal":
        d.rounded_rectangle([x0, y0 + s * 0.08, x0 + s, y0 + s * 0.92], max(1, s * 0.08), outline=c, width=int(lw))
        stroke(d, [(x0 + s * 0.2, y0 + s * 0.34), (x0 + s * 0.4, y0 + s * 0.5), (x0 + s * 0.2, y0 + s * 0.66)], c, lw)
        stroke(d, [(x0 + s * 0.5, y0 + s * 0.68), (x0 + s * 0.78, y0 + s * 0.68)], c, lw)
    elif name == "clock":
        d.ellipse([x0, y0, x0 + s, y0 + s], outline=c, width=int(lw))
        stroke(d, [(x0 + s * 0.5, y0 + s * 0.5), (x0 + s * 0.5, y0 + s * 0.24)], c, lw)
        stroke(d, [(x0 + s * 0.5, y0 + s * 0.5), (x0 + s * 0.7, y0 + s * 0.58)], c, lw)
    elif name == "check":
        stroke(d, [(x0 + s * 0.12, y0 + s * 0.52), (x0 + s * 0.4, y0 + s * 0.78), (x0 + s * 0.88, y0 + s * 0.22)],
               c, lw * 1.3)
    elif name == "spark":
        pts = []
        for i in range(8):
            ang = -math.pi / 2 + i * math.pi / 4
            rr = s if i % 2 == 0 else s * 0.36
            pts.append((x0 + r + math.cos(ang) * rr * 0.5, y0 + r + math.sin(ang) * rr * 0.5))
        d.polygon(pts, fill=c)
    elif name == "plug":
        stroke(d, [(x0 + s * 0.3, y0 + s * 0.1), (x0 + s * 0.3, y0 + s * 0.34)], c, lw)
        stroke(d, [(x0 + s * 0.7, y0 + s * 0.1), (x0 + s * 0.7, y0 + s * 0.34)], c, lw)
        d.rounded_rectangle([x0 + s * 0.18, y0 + s * 0.34, x0 + s * 0.82, y0 + s * 0.62], max(1, s * 0.06),
                            outline=c, width=int(lw))
        stroke(d, [(x0 + s * 0.5, y0 + s * 0.62), (x0 + s * 0.5, y0 + s * 0.92)], c, lw)
    elif name == "wave":
        for i, hh in enumerate((0.3, 0.62, 0.92, 0.58, 0.34)):
            xx = x0 + s * (0.14 + i * 0.18)
            stroke(d, [(xx, y0 + s * (0.5 - hh / 2)), (xx, y0 + s * (0.5 + hh / 2))], c, lw * 1.4)
    elif name == "folder":
        stroke(d, [(x0 + s * 0.08, y0 + s * 0.28), (x0 + s * 0.4, y0 + s * 0.28), (x0 + s * 0.5, y0 + s * 0.4),
                   (x0 + s * 0.92, y0 + s * 0.4), (x0 + s * 0.92, y0 + s * 0.86), (x0 + s * 0.08, y0 + s * 0.86),
                   (x0 + s * 0.08, y0 + s * 0.28)], c, lw)
    elif name == "chat":
        d.rounded_rectangle([x0 + s * 0.06, y0 + s * 0.12, x0 + s * 0.94, y0 + s * 0.78], max(1, s * 0.16),
                            outline=c, width=int(lw))
        stroke(d, [(x0 + s * 0.3, y0 + s * 0.78), (x0 + s * 0.28, y0 + s * 0.94), (x0 + s * 0.46, y0 + s * 0.78)], c, lw)
    elif name == "play":
        d.polygon([(x0 + s * 0.28, y0 + s * 0.16), (x0 + s * 0.28, y0 + s * 0.84), (x0 + s * 0.84, y0 + s * 0.5)], fill=c)
    elif name == "dot":
        d.ellipse([x0, y0, x0 + s, y0 + s], fill=c)


def glow(img, cam, xy, radius, color=ACCENT, alpha=90):
    """径向光晕：边缘衰减到 0，不出现方形边界。"""
    x, y = cam.p(*xy)
    r = cam.s(radius)
    size = int(r * 2)
    if size < 4:
        return
    ys, xs = np.mgrid[0:size, 0:size]
    d = np.sqrt((xs - size / 2) ** 2 + (ys - size / 2) ** 2) / (size / 2)
    a = (np.clip(1 - d, 0, 1) ** 2.2 * alpha).astype(np.uint8)
    layer = np.zeros((size, size, 4), np.uint8)
    layer[..., 0], layer[..., 1], layer[..., 2] = color
    layer[..., 3] = a
    img.alpha_composite(Image.fromarray(layer, "RGBA"), (int(x - r), int(y - r)))


def cursor(img, cam, x, y, t, scale=1.0, color=(30, 24, 20)):
    """箭头光标 + 点击涟漪。"""
    px, py = cam.p(x, y)
    s = cam.s(26 * scale)
    d = ImageDraw.Draw(img)
    pts = [(px, py), (px + s * 0.0, py + s * 0.95), (px + s * 0.24, py + s * 0.7), (px + s * 0.42, py + s * 1.05),
           (px + s * 0.58, py + s * 0.96), (px + s * 0.4, py + s * 0.62), (px + s * 0.72, py + s * 0.6)]
    d.polygon(pts, fill=(255, 255, 255, 255), outline=color + (255,))
    d.line(pts + [pts[0]], fill=color + (255,), width=max(2, int(cam.s(1.6))))


# ---------------- 通用 UI ----------------
def progress(img, cam, box, v, color=ACCENT, bgc=(236, 227, 214), r=3):
    x0, y0, x1, y1 = box
    a = cam.p(x0, y0)
    b = cam.p(x1, y1)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([a[0], a[1], b[0], b[1]], cam.s(r), fill=bgc + (255,))
    if v > 0:
        wx = a[0] + (b[0] - a[0]) * clamp(v)
        d.rounded_rectangle([a[0], a[1], max(a[0] + 1, wx), b[1]], cam.s(r), fill=color + (255,))


def line_dash(img, cam, x0, y0, x1, y1, color=LINE, width=1, dash=8, gap=6, alpha=255, offset=0):
    p0 = cam.p(x0, y0)
    p1 = cam.p(x1, y1)
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy)
    if L <= 0:
        return
    ux, uy = dx / L, dy / L
    d = ImageDraw.Draw(img)
    step = cam.s(dash + gap)
    dd = cam.s(dash)
    s = offset % (dash + gap)
    pos = -s
    while pos < L:
        a = max(0, pos)
        b = min(L, pos + dd)
        if b > a:
            d.line([(p0[0] + ux * a, p0[1] + uy * a), (p0[0] + ux * b, p0[1] + uy * b)],
                   fill=color + (alpha,), width=max(1, int(cam.s(width))))
        pos += step


def bezier(p0, p1, p2, p3, n=40):
    out = []
    for i in range(n + 1):
        t = i / n
        mt = 1 - t
        x = mt ** 3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t ** 3 * p3[0]
        y = mt ** 3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t ** 3 * p3[1]
        out.append((x, y))
    return out


# ---------------- 函数式薄封装（供 scenes 使用） ----------------
def bg_light():
    return bg("light")


def bg_dark():
    return bg("dark")


def _layer(w, h):
    return Image.new("RGBA", (max(1, int(w)), max(1, int(h))), (0, 0, 0, 0))


def fill_rect(img, cam, box, color, a=1.0):
    p0 = cam.p(box[0], box[1])
    p1 = cam.p(box[2], box[3])
    w, h = p1[0] - p0[0], p1[1] - p0[1]
    if w < 0.5 or h < 0.5:
        return
    a = clamp(a)
    if a >= 0.999:
        ImageDraw.Draw(img).rectangle([p0, p1], fill=color + (255,))
        return
    layer = _layer(w, h)
    ImageDraw.Draw(layer).rectangle([0, 0, w, h], fill=color + (int(a * 255),))
    img.alpha_composite(layer, (int(p0[0]), int(p0[1])))


def stroke_rect(img, cam, box, r, fill=None, a=1.0, outline=None, width=1.0, oa=1.0):
    p0 = cam.p(box[0], box[1])
    p1 = cam.p(box[2], box[3])
    w, h = p1[0] - p0[0], p1[1] - p0[1]
    if w < 0.5 or h < 0.5:
        return
    a = clamp(a)
    oa = clamp(oa)
    rr = min(cam.s(r), w / 2, h / 2)
    lw = max(1, int(cam.s(width)))
    if fill is not None and a >= 0.999 and (outline is None or oa >= 0.999):
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([p0, p1], rr, fill=fill + (255,))
        if outline is not None:
            d.rounded_rectangle([p0, p1], rr, outline=outline + (255,), width=lw)
        return
    layer = _layer(w + 2, h + 2)
    d = ImageDraw.Draw(layer)
    if fill is not None and a > 0:
        d.rounded_rectangle([1, 1, w + 1, h + 1], rr, fill=fill + (int(a * 255),))
    if outline is not None and oa > 0:
        d.rounded_rectangle([1, 1, w + 1, h + 1], rr, outline=outline + (int(oa * 255),), width=lw)
    img.alpha_composite(layer, (int(p0[0]) - 1, int(p0[1]) - 1))


def fill_circle(img, cam, xy, r, color, a=1.0):
    p = cam.p(xy[0], xy[1])
    rr = cam.s(r)
    if rr < 0.5:
        return
    a = clamp(a)
    if a >= 0.999:
        ImageDraw.Draw(img).ellipse([p[0] - rr, p[1] - rr, p[0] + rr, p[1] + rr], fill=color + (255,))
        return
    size = rr * 2 + 2
    layer = _layer(size, size)
    ImageDraw.Draw(layer).ellipse([1, 1, size - 1, size - 1], fill=color + (int(a * 255),))
    img.alpha_composite(layer, (int(p[0] - rr) - 1, int(p[1] - rr) - 1))


def stroke_line(img, cam, pts, color, width=1.5, a=1.0):
    sp = [cam.p(x, y) for x, y in pts]
    a = clamp(a)
    if a <= 0.003:
        return
    lw = max(1, int(cam.s(width)))
    if a >= 0.999:
        ImageDraw.Draw(img).line(sp, fill=color + (255,), width=lw, joint="curve")
        return
    xs = [p[0] for p in sp]
    ys = [p[1] for p in sp]
    pad = lw + 2
    x0, y0 = min(xs) - pad, min(ys) - pad
    w, h = max(xs) - x0 + pad, max(ys) - y0 + pad
    layer = _layer(w, h)
    ImageDraw.Draw(layer).line([(p[0] - x0, p[1] - y0) for p in sp], fill=color + (int(a * 255),),
                               width=lw, joint="curve")
    img.alpha_composite(layer, (int(x0), int(y0)))


def shadow(img, cam, box, r=20, level=2, a=1.0):
    shadow_box(img, cam, box, r=r, fill=None, shadow=({1: 0.30, 2: 0.42, 3: 0.55}[level],
                                                         {1: 16, 2: 30, 3: 48}[level],
                                                         {1: 4, 2: 12, 3: 22}[level]), alpha=0)


WHITE = (255, 255, 255)
CREAM = BG
CREAM_HI = (255, 252, 247)
CARD_SOFT = (252, 248, 242)
ACCENT_HI = ACCENT_L


# ---------------- 透视 / 投影 ----------------
def find_coeffs(dst_pts, src_pts):
    """解 8x8 线性方程，得到 PIL PERSPECTIVE 需要的系数（输出→输入）。"""
    import numpy as np
    A, b = [], []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        b.append(v)
    res = np.linalg.solve(np.array(A, dtype=np.float64), np.array(b, dtype=np.float64))
    return res.tolist()


def warp_quad(src, quad, blur=0.0, brightness=1.0, size=(W, H)):
    """把 src 透视投影到 quad（左上、右上、右下、左下），返回整幅画布大小的 RGBA。"""
    if blur > 0.2:
        src = src.filter(ImageFilter.GaussianBlur(blur))
    if brightness != 1.0:
        src = Image.eval(src, lambda v: min(255, int(v * brightness)))
    sw, sh = src.size
    coeffs = find_coeffs(quad, [(0, 0), (sw, 0), (sw, sh), (0, sh)])
    out = src.transform(size, Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    return out


def quad_from_box(x0, y0, x1, y1, skew=0.0, rot=0.0):
    """按框生成一个带轻微透视的四边形。"""
    w, h = x1 - x0, y1 - y0
    dx = w * skew
    dy = h * rot
    return [(x0 + dx, y0 + dy), (x1, y0), (x1 - dx, y1 + dy * 0.6), (x0, y1)]


def shadow_quad(img, quad, blur=44, alpha=150, dy=26, color=(70, 42, 14)):
    from PIL import Image as _I, ImageDraw as _D
    m = _I.new("L", (W, H), 0)
    _D.Draw(m).polygon([(x, y + dy) for x, y in quad], fill=alpha)
    m = m.filter(ImageFilter.GaussianBlur(blur))
    layer = _I.new("RGBA", (W, H), color + (255,))
    layer.putalpha(m)
    img.alpha_composite(layer)


def stick(img, src, quad, blur=0.0, shadow=150, brightness=1.0):
    if shadow > 0:
        shadow_quad(img, quad, blur=48, alpha=shadow, dy=30)
    img.alpha_composite(warp_quad(src, quad, blur, brightness))
