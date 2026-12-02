"""八个镜头：全部矢量绘制，按时间 t 演出。"""
import math

from PIL import Image, ImageDraw, ImageFilter

import ui
import viz
from viz import (ACCENT, ACCENT_HI, ACCENT_SOFT, BLUE, CREAM, CREAM_HI, DARK, DARK2, FAINT, GREEN, INK,
                 LINE, MUTED, RED, WHITE, Cam, cam_at, clamp, eio, eo, eo5, lerp, seg, spring)

W, H = 1920, 1080
WIN = (170, 100, 1750, 980)
SIDE_W = 236
CHAT_X0 = 406
CHAT_X1 = 1040
WB_X0 = 1028
WB_X1 = 1750


def beat(sc, i):
    lines = sc["lines"]
    if i < len(lines):
        return lines[i].get("rel", lines[i]["start"] - sc["start"])
    return sc["dur"]


class C:
    """把 img+cam 包一层，少写参数。"""

    def __init__(self, img, cam):
        self.img = img
        self.cam = cam

    def text(self, x, y, s, size, color=INK, weight="regular", anchor="lt", a=1.0, spacing=0.0):
        viz.text(self.img, self.cam, (x, y), s, size, color, weight, anchor, int(255 * clamp(a)), spacing)

    def tw(self, s, size, weight="regular", spacing=0.0):
        f = viz.F(size * self.cam.scale, weight)
        return f.getlength(s) / self.cam.scale

    def wrap(self, s, size, maxw, weight="regular"):
        return viz.wrap(s, viz.F(size, weight), maxw)

    def rrect(self, x0, y0, x1, y1, r, fill=None, a=1.0, outline=None, width=1.0, oa=1.0):
        viz.stroke_rect(self.img, self.cam, (x0, y0, x1, y1), r, fill, clamp(a), outline, width, oa)

    def rect(self, x0, y0, x1, y1, fill, a=1.0):
        viz.fill_rect(self.img, self.cam, (x0, y0, x1, y1), fill, clamp(a))

    def arc(self, x0, y0, x1, y1, start, end, color, width=2, a=1.0):
        p0 = self.cam.p(x0, y0)
        p1 = self.cam.p(x1, y1)
        ImageDraw.Draw(self.img).arc([p0, p1], start, end, fill=color + (int(clamp(a) * 255),),
                                     width=max(1, int(self.cam.s(width))))

    def circle(self, x, y, r, fill, a=1.0):
        viz.fill_circle(self.img, self.cam, (x, y), r, fill, clamp(a))

    def line(self, pts, color, width=1.5, a=1.0):
        viz.stroke_line(self.img, self.cam, pts, color, width, clamp(a))

    def icon(self, kind, x, y, s, color=INK, a=1.0, lw=1.8):
        ui.icon(self, kind, x, y, s, color, a, lw)

    def shadow(self, box, r=20, level=2, a=1.0):
        viz.shadow(self.img, self.cam, box, r, level, clamp(a))

    def panel(self, box, r=20, fill=WHITE, shadow=2, a=1.0, outline=None):
        self.shadow(box, r, shadow, a)
        self.rrect(box[0], box[1], box[2], box[3], r, fill, a, outline=outline)

    def img_paste(self, im, x, y, a=1.0):
        self.img.alpha_composite(im, (int(x), int(y)))

    def glow(self, x, y, r, color=ACCENT, a=90):
        viz.glow(self.img, self.cam, (x, y), r, color, a)


# ---------------- 镜头：离屏渲染 + 透视 ----------------
def crop_at(keys, t):
    """keys: [(t, x0,y0,x1,y1)]，平滑插值裁剪框。"""
    if t <= keys[0][0]:
        return keys[0][1:]
    for i in range(len(keys) - 1):
        t0 = keys[i][0]
        t1 = keys[i + 1][0]
        if t0 <= t <= t1:
            k = eio((t - t0) / max(0.001, t1 - t0))
            return tuple(lerp(keys[i][j], keys[i + 1][j], k) for j in range(1, 5))
    return keys[-1][1:]


def hero(img, layer, crop, dst, skew=-0.035, blur=0.0, shadow=140, push=0.0):
    x0, y0, x1, y1 = dst
    cw = max(1.0, crop[2] - crop[0])
    ch = max(1.0, crop[3] - crop[1])
    bw, bh = x1 - x0, y1 - y0
    # 等比 contain
    if cw / ch > bw / bh:
        w, h = bw, bw * ch / cw
    else:
        w, h = bh * cw / ch, bh
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    w *= 1 + push
    h *= 1 + push
    src = layer.crop((int(crop[0]), int(crop[1]), int(crop[2]), int(crop[3])))
    quad = viz.quad_from_box(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, skew=skew, rot=0.01)
    viz.stick(img, src, quad, blur=blur, shadow=shadow)


def headline(c, x, y, idx, lines, sub, t, t0, a=1.0, size=74, light=False):
    col = WHITE if light else INK
    sub_col = (236, 222, 208) if light else MUTED
    c.line([(x, y - 46), (x + 34 * eo(seg(t, t0, t0 + 0.5)), y - 46)], ACCENT, 2.4, a)
    c.text(x + 46, y - 56, idx, 13, ACCENT, "medium", "lt", a, spacing=1.6)
    for i, ln in enumerate(lines):
        k = eo(seg(t, t0 + 0.12 + i * 0.22, t0 + 0.7 + i * 0.22))
        if k <= 0:
            continue
        pad = 2
        tl = len(ln)
        n = int(tl * k)
        c.text(x, y + i * size * 1.12 + pad, ln[:n], size, col, "serif", "lt", a * min(1, k * 1.6), spacing=2)
        if n < tl:
            cw = c.tw(ln[:n], size, "bold", 1.5)
            c.rect(x + cw + 4, y + i * size * 1.12 + size * 0.12,
                   x + cw + 6, y + i * size * 1.12 + size * 0.92, ACCENT, a * 0.8)
    ks = eo(seg(t, t0 + 0.5, t0 + 1.3))
    if ks > 0:
        c.text(x, y + len(lines) * size * 1.12 + 30, sub, 17, sub_col, "regular", "lt", a * ks)


def chapter(img, t, idx, title, t_start=0.0, dur=1.1):
    """场次卡：暗底 + 大号编号 + 标题，向上擦除退场。"""
    local = t - t_start
    if local < 0 or local > dur:
        return
    k = eo(clamp(local / 0.35))
    out = eio(seg(local, dur - 0.35, dur))
    layer = Image.new("RGBA", (W, H), (14, 11, 9, int(255 * (1 - out))))
    d = ImageDraw.Draw(layer)
    # 细线网格
    for i in range(6):
        d.line([(0, 180 + i * 150), (W, 180 + i * 150)], fill=(90, 64, 42, int(26 * (1 - out))))
    img.alpha_composite(layer)
    cx = 180
    c = C(img, Cam(1.0))
    a = (1 - out) * k
    c.text(cx, 400 - (1 - k) * 20, idx, 150, (70, 48, 30), "black", "lt", a)
    c.line([(cx + 4, 580), (cx + 120 * k, 580)], ACCENT, 3, a)
    c.text(cx + 4, 610, title, 34, (238, 226, 212), "medium", "lt", a, spacing=2)
    c.text(cx + 4, 668, "橙子 AI · PRODUCT FILM", 11, (120, 98, 80), "regular", "lt", a * 0.9, spacing=3)


# ---------------- 通用零件 ----------------
def window_base(c, a=1.0, side_reveal=1.0, chat_a=1.0, wb_a=1.0, wb_dx=0.0, active="新对话"):
    ui.app_window(c, WIN[0], WIN[1], WIN[2] - WIN[0], WIN[3] - WIN[1], a)
    if side_reveal > 0:
        ui.sidebar(c, WIN[0], WIN[1] + 46, SIDE_W, WIN[3] - WIN[1] - 46, a * side_reveal, active, side_reveal)


def chapter_tag(c, idx, title, a=1.0, y=36, color=None):
    color = color or MUTED
    c.line([(120, y + 22), (120 + 26 * eo(a), y + 22)], ACCENT, 2, a)
    c.text(156, y, idx, 12, ACCENT, "medium", "lt", a, spacing=1.2)
    c.text(156 + 30, y, title, 13, color, "regular", "lt", a)


def typing_text(c, x, y, s, size, color, weight, t, t0, t1, a=1.0):
    p = clamp((t - t0) / max(0.01, t1 - t0))
    n = int(len(s) * p)
    c.text(x, y, s[:n], size, color, weight, "lt", a)
    if 0 < p < 1:
        cw = c.tw(s[:n], size, weight)
        c.rect(x + cw + 2, y + 2, x + cw + 4, y + size * 1.05, ACCENT, a * 0.9)
    return n


# ---------------- 01 钩子 ----------------
CARDS = [
    ("mail", "邮件 · 12 封未读", 210, 210, 430, 260),
    ("sheet", "Q3 渠道数据.xlsx", 760, 150, 470, 300),
    ("doc", "调研速记.md", 1290, 250, 380, 250),
    ("chat", "群消息 · 3 个未回", 380, 560, 420, 230),
    ("code", "run_script.py", 980, 560, 380, 240),
    ("slide", "汇报 v3 副本.pptx", 1450, 600, 340, 250),
]


def mini_card(c, kind, title, x, y, w, h, a=1.0, dim=0.0):
    c.panel((x, y, x + w, y + h), 12, (255, 253, 249), 2, a)
    c.rrect(x, y, x + w, y + 34, 12, (250, 244, 235), a, outline=(240, 230, 216), width=1, oa=a)
    c.rect(x, y + 24, x + w, y + 34, (250, 244, 235), a)
    for i, col in enumerate([(226, 200, 176), (232, 208, 186), (238, 216, 196)]):
        c.circle(x + 16 + i * 13, y + 17, 3.6, col, a)
    c.text(x + w / 2, y + 17, title, 11, MUTED, "medium", "mm", a * 0.95)
    if kind == "mail":
        for i in range(3):
            c.rect(x + 18, y + 52 + i * 44, x + w - 18, y + 84 + i * 44, (252, 248, 242), a)
            c.circle(x + 34, y + 68 + i * 44, 8, (236, 220, 200), a)
            c.rect(x + 50, y + 62 + i * 44, x + 50 + 120, y + 68 + i * 44, (226, 214, 198), a)
            c.rect(x + 50, y + 74 + i * 44, x + 50 + 180, y + 79 + i * 44, (238, 230, 218), a)
    elif kind == "sheet":
        for r in range(4):
            for cix in range(4):
                c.rrect(x + 16 + cix * (w - 32) / 4, y + 50 + r * 44, x + 16 + (cix + 1) * (w - 32) / 4 - 4,
                        y + 88 + r * 44, 3, (250, 246, 239) if r else (240, 232, 221), a)
    elif kind == "doc":
        for i, ww in enumerate((0.7, 0.9, 0.8, 0.55)):
            c.rect(x + 20, y + 58 + i * 26, x + 20 + (w - 40) * ww, y + 64 + i * 26, (230, 220, 206), a)
    elif kind == "chat":
        c.rrect(x + 16, y + 52, x + w - 90, y + 96, 12, (255, 240, 222), a)
        c.rrect(x + 80, y + 108, x + w - 16, y + 152, 12, (240, 233, 223), a)
    elif kind == "code":
        for i, ww in enumerate((0.55, 0.78, 0.42, 0.66, 0.3)):
            c.rect(x + 18, y + 54 + i * 24, x + 18 + (w - 36) * ww * 0.5, y + 58 + i * 24,
                   (120, 150, 200) if i % 2 else (200, 190, 176), a * 0.55)
    elif kind == "slide":
        c.rrect(x + 18, y + 52, x + w - 18, y + h - 24, 8, (252, 246, 238), a)
        c.rect(x + 34, y + 72, x + 34 + 90, y + 80, (226, 212, 194), a)
        c.rect(x + 34, y + 94, x + 34 + 150, y + 122, (240, 231, 218), a)
    if dim > 0:
        c.rrect(x, y, x + w, y + h, 12, (18, 14, 11), dim, )


def s1_hook(img, t, sc):
    img.alpha_composite(viz.bg_dark())
    # 光晕呼吸
    c = C(img, Cam(1.0))
    c.glow(1500, 900, 520, (120, 60, 20), 70)
    c.glow(300, 200, 420, (90, 45, 16), 45)

    b = [beat(sc, i) for i in range(6)]
    cam = cam_at([(0, 1.16, 960, 560), (b[3], 1.06, 1000, 570), (b[4], 1.0, 960, 540), (sc["dur"], 1.03, 960, 540)], t)
    c = C(img, cam)

    # 桌面背景网格
    for i in range(9):
        xx = 120 + i * 200
        c.line([(xx, 60), (xx, 1020)], (52, 40, 30), 1, 0.20)
    for j in range(6):
        yy = 100 + j * 180
        c.line([(100, yy), (1820, yy)], (52, 40, 30), 1, 0.20)

    # 时间
    ui.term_text(c, 120, 96, "周一  09:00", 20, (196, 168, 142), 0.85)
    c.circle(360, 107, 4, ACCENT, 0.6 + 0.4 * math.sin(t * 3))

    # 卡片依次出现
    for i, (kind, title, x, y, w, h) in enumerate(CARDS):
        t0 = 0.6 + i * 0.85
        p = spring(seg(t, t0, t0 + 0.7))
        if p <= 0:
            continue
        drift_x = math.sin(t * 0.6 + i) * 7
        drift_y = math.cos(t * 0.5 + i * 1.7) * 6
        mini_card(c, kind, title, x + drift_x, y + drift_y - (1 - p) * 40, w, h, p * 0.96)
        # 未读红点
        if kind in ("mail", "chat") and t > b[2]:
            c.circle(x + w - 26 + drift_x, y + 17 + drift_y, 6, RED, 0.9)

    # 复制粘贴的碎片线
    if t > b[1]:
        k = seg(t, b[1], b[2])
        pts = [(300, 420), (700, 300), (1040, 470), (1350, 380), (1600, 520)]
        for i in range(len(pts) - 1):
            c.line([pts[i], pts[i + 1]], (120, 70, 40), 1.2, 0.25 * k)
            pr = clamp(k * 2 - i * 0.3)
            if 0 < pr < 1:
                mx = lerp(pts[i][0], pts[i + 1][0], pr)
                my = lerp(pts[i][1], pts[i + 1][1], pr)
                c.circle(mx, my, 3, ACCENT, 0.7 * k)

    # 窗口计数
    if t > b[3]:
        k = seg(t, b[3], b[3] + 2.2)
        n = int(eo(k) * 17)
        ck = 0.92 * (1 - seg(t, b[4] + 0.8, b[5] - 0.2))
        c.text(168, 812, "%02d" % n, 96, (120, 82, 50), "black", "lt", ck)
        c.text(176, 930, "个窗口同时开着", 14, (152, 122, 96), "regular", "lt", ck * 0.85)
        c.line([(176, 918), (420, 918)], (116, 78, 46), 1.2, ck * 0.55)

    # 收束：工具太多 → 一条链路
    if t > b[4]:
        k = eio(seg(t, b[4], b[4] + 1.6)) * (1 - seg(t, b[5] - 0.8, b[5] - 0.1))
        c.rrect(0, 0, W, H, 0, DARK, 0.55 * k)
        c.rrect(W / 2 - 500, 440, W / 2 + 520, 600, 20, (16, 12, 9), 0.55 * k)
        s = "工具太多，工作本来是连着的。"
        typing_text(c, W / 2 - 470, 470, s, 52, (250, 240, 228), "medium", t, b[4] + 0.2, b[4] + 2.2, k)
        c.line([(W / 2 - 470, 560), (W / 2 - 470 + 120 * k, 560)], ACCENT, 2.5, k)

    if t > b[5]:
        k = eio(seg(t, b[5], b[5] + 1.2))
        c.rrect(0, 0, W, H, 0, DARK, 0.5 * k)
        dx = W / 2
        c.glow(dx, 540, 160 + 40 * math.sin(t * 3), ACCENT, int(120 * k))
        c.circle(dx, 540, 16 + 3 * math.sin(t * 4), ACCENT, k)
        c.circle(dx, 540, 46, ACCENT, 0.10 * k)
        c.text(dx, 620, "如果有一个 AI…", 30, (236, 220, 202), "light", "mt", 0.85 * k, spacing=2)


# ---------------- 02 亮相 ----------------
def wb_files(c, a=1.0, reveal=1.0, sel="方案.md"):
    rows = [("folder", "竞品调研", 0), ("doc", "资料 · 3 份", 1), ("table", "对比表.csv", 1),
            ("doc", "方案.md", 1), ("slides", "汇报大纲.md", 1)]
    yy = 244
    for i, (k, name, depth) in enumerate(rows):
        if reveal < i / len(rows):
            continue
        kk = clamp((reveal - i / len(rows)) * 3)
        x = WB_X0 + 46 + depth * 16
        active = name == sel
        if active:
            c.rrect(WB_X0 + 32, yy - 12, WB_X0 + 230, yy + 12, 7, (255, 238, 216), a * kk * 0.9)
        c.icon(k, x, yy - 8, 14, ACCENT if active else MUTED, a * kk * (0.9 if not active else 1))
        c.text(x + 20, yy, name, 12.5, INK if active else MUTED, "medium" if active else "regular", "lm", a * kk)
        yy += 35


def wb_preview(c, a=1.0, reveal=0.0, t=0.0):
    if a <= 0:
        return
    c.line([(1238, 214), (1238, 962)], LINE, 1, a * 0.7)
    blocks = [("h1", "竞品对比方案"), ("rule", ""),
              ("p", "过去两个季度，头部三家份额从 41% 到 37%，中端价格带成为主要增量。"),
              ("h2", "关键差异"), ("bullet", "价格带低 23%，渠道少 3 个"),
              ("bullet", "上新快一倍，复购率高 5pt")]
    yy = 244
    for i, (kind, val) in enumerate(blocks):
        k = clamp((reveal - i) * 2)
        if k <= 0:
            break
        if kind == "h1":
            c.text(1266, yy, val, 24, INK, "bold", "lt", a * k)
            yy += 44
        elif kind == "rule":
            c.rect(1266, yy - 12, 1266 + 42, yy - 9, ACCENT, a * k)
            yy += 12
        elif kind == "h2":
            c.text(1266, yy, val, 13.5, INK, "medium", "lt", a * k)
            yy += 30
        elif kind == "p":
            for ln in c.wrap(val, 12.5, 400):
                c.text(1266, yy, ln, 12.5, (78, 70, 62), "regular", "lt", a * k)
                yy += 22
            yy += 12
        elif kind == "bullet":
            c.circle(1270, yy + 8, 2.4, ACCENT, a * k)
            c.text(1280, yy, val, 12.5, (78, 70, 62), "regular", "lt", a * k)
            yy += 26
    if reveal > 6:
        c.text(1266, 470, "差异表", 12.5, INK, "medium", "lt", a)
        ui.table_view(c, 1266, 496, 400, (reveal - 6) * 1.4, a, t)


def s2_reveal(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(5)]
    dur = sc["dur"]
    c0 = C(img, Cam(1.0))
    c0.glow(1560, 260, 540, ACCENT, 46)
    c0.glow(300, 900, 420, ACCENT, 22)

    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    c = C(layer, Cam(1.0))
    open_p = spring(seg(t, b[0] - 0.75, b[0] + 0.45))
    side_p = spring(seg(t, b[0] + 0.05, b[0] + 1.0))
    wb_p = eio(seg(t, b[1] + 0.2, b[1] + 1.2))
    if open_p > 0.02:
        ui.app_window(c, WIN[0], WIN[1], WIN[2] - WIN[0], WIN[3] - WIN[1], open_p, 22)
        ui.sidebar(c, WIN[0], WIN[1] + 46, SIDE_W, WIN[3] - WIN[1] - 46, open_p, "新对话", side_p * open_p)
        ca = open_p * side_p
        ui.chat_header(c, CHAT_X0, 150, CHAT_X1 - CHAT_X0, ca, "竞品资料 → 对比方案")
        ka = ca * (1 - seg(t, b[3] - 0.5, b[3] - 0.08))
        if ka > 0.02:
            y = 246
            c.text(430, y, "早上好，小周。", 27, INK, "medium", "lt", ka)
            c.text(430, y + 48, "今天先做竞品，还是先出周报？", 27, INK, "light", "lt", ka * 0.95)
            sugs = ["整理竞品资料", "生成周报", "跑一遍数据巡检"]
            yy = y + 124
            for i, sg in enumerate(sugs):
                k = ka * eo(seg(t, b[1] + 0.2 + i * 0.12, b[1] + 0.65 + i * 0.12))
                if k <= 0:
                    continue
                w = c.tw(sg, 12.5) + 28
                c.rrect(430, yy, 430 + w, yy + 32, 16, WHITE, k, outline=(236, 224, 210), width=1, oa=k)
                c.text(444, yy + 16, sg, 12.5, MUTED, "medium", "lm", k)
                yy += 40
        kb = ca * seg(t, b[3] - 0.35, b[3] + 0.1)
        if kb > 0.02:
            y = 246
            y = ui.user_bubble(c, 400, y, 634, "把这三份竞品资料整理成对比方案，再做一份汇报大纲。", kb, 13, 400)
            y = ui.assistant_head(c, 420, y + 6, kb)
            c.text(450, y + 6, "收到。我先读资料，再做对比，最后出方案。", 14, INK, "regular", "lt", kb)
            y += 42
            for i, label in enumerate(("读取三份竞品资料", "提取差异，生成对比表", "写方案与汇报大纲")):
                k = kb * eo(seg(t, b[3] + 0.5 + i * 0.5, b[3] + 0.9 + i * 0.5))
                if k <= 0:
                    continue
                yy = y + i * 42
                c.rrect(430, yy, 1000, yy + 32, 8, (255, 253, 249), k * 0.95, outline=(238, 228, 214), width=1, oa=k)
                c.circle(447, yy + 16, 8, (238, 228, 214), k)
                c.text(466, yy + 16, label, 12, MUTED, "regular", "lm", k)
        ui.composer(c, CHAT_X0 + 24, 884, CHAT_X1 - CHAT_X0 - 48, 88, "", 0, ca)
        typed = "把这三份竞品资料整理成对比方案，再做一份汇报大纲"
        if b[2] < t < b[3] - 0.2:
            p = seg(t, b[2] + 0.3, b[3] - 0.25)
            n = int(len(typed) * p)
            c.text(CHAT_X0 + 42, 900, typed[:n], 13, INK, "regular", "lt", ca)
            if n < len(typed) and int(t * 3) % 2 == 0:
                cw = c.tw(typed[:n], 13)
                c.rect(CHAT_X0 + 42 + cw + 1.5, 898, CHAT_X0 + 43.6 + cw, 920, ACCENT, ca * 0.9)
        if wb_p > 0.01:
            wa = open_p * wb_p
            c.line([(WB_X0, 146), (WB_X0, 962)], LINE, 1, wa * 0.8)
            c.text(WB_X0 + 24, 154, "工作区", 14, INK, "medium", "lt", wa)
            c.text(WB_X0 + 24, 178, "竞品调研 · 12 个文件", 10.5, FAINT, "regular", "lt", wa * 0.95)
            for i, tb in enumerate(("文件", "预览")):
                c.text(WB_X0 + 468 + i * 54, 156, tb, 12, INK if i == 0 else FAINT,
                       "medium" if i == 0 else "regular", "lt", wa * (1 if i == 0 else 0.8))
            c.line([(WB_X0, 206), (WB_X1, 206)], LINE, 1, wa * 0.7)
            wb_files(c, wa, wb_p * 1.2)
            wb_preview(c, wa, seg(t, b[1] + 0.6, b[2] + 1.4) * 10, t)
            if t > b[4] - 0.2:
                k = eo(seg(t, b[4] - 0.2, b[4] + 0.45))
                c.panel((1258, 800, 1678, 892), 14, WHITE, 2, ca * k * 0.98, outline=(240, 214, 186))

    # 入场：窗口从右侧滑入
    slide = (1 - spring(seg(t, b[0] - 0.75, b[0] + 0.4))) * 120
    crop = crop_at([(0, 170, 100, 1750, 980), (b[1], 300, 110, 1300, 975),
                    (b[2], 392, 118, 1078, 972), (b[4], 392, 118, 1078, 972), (dur, 380, 112, 1090, 976)], t)
    hero(img, layer, crop, (830 + slide, 96, 1960, 1010), skew=-0.03, shadow=112,
         push=0.012 * seg(t, b[2], dur))

    c2 = C(img, Cam(1.0))
    headline(c2, 132, 360, "01 / 同屏", ["不只是", "聊天窗口"], "左边对话，右边工作区。文件、表格、终端，都在眼前。", t, b[0] - 0.3)
    # 能力小标签
    tags = ["对话", "文件", "终端", "项目"]
    tx = 134
    for i, tg in enumerate(tags):
        k = eo(seg(t, b[1] + 0.1 + i * 0.12, b[1] + 0.5 + i * 0.12))
        if k <= 0:
            continue
        w = c2.tw(tg, 12) + 26
        c2.rrect(tx, 640, tx + w, 668, 14, WHITE, 0.75 * k, outline=(230, 218, 202), width=1, oa=k)
        c2.text(tx + 13, 654, tg, 12, MUTED, "medium", "lm", k)
        tx += w + 10



# ---------------- 03 一句话到交付 ----------------
CHECK = ["读取三份竞品资料", "提取要点，生成对比表", "写方案正文", "补齐数据与图表", "排汇报大纲"]


def s3_delivery(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(8)]
    dur = sc["dur"]
    c0 = C(img, Cam(1.0))
    c0.glow(1600, 900, 480, ACCENT, 34)

    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    c = C(layer, Cam(1.0))
    ui.app_window(c, WIN[0], WIN[1], WIN[2] - WIN[0], WIN[3] - WIN[1], 1.0, 22)
    ui.sidebar(c, WIN[0], WIN[1] + 46, SIDE_W, WIN[3] - WIN[1] - 46, 1.0, "新对话", 1.0)
    ui.chat_header(c, CHAT_X0, 150, CHAT_X1 - CHAT_X0, 1.0, "竞品资料 → 对比方案")

    y = 246
    y = ui.user_bubble(c, 400, y, 634, "把这三份竞品资料整理成对比方案，再做一份汇报大纲。", 1.0, 12.5, 386)
    y = ui.assistant_head(c, 420, y + 2)
    c.text(450, y, "好，我按五步来做。", 13, INK, "regular", "lt", 1.0)
    ty = y + 30
    for i, label in enumerate(CHECK):
        t_done = b[min(2 + i, 6)]
        if t < t_done - 2.0:
            continue
        done = clamp((t - t_done) / 0.45)
        running = clamp((t - (t_done - 1.5)) / 1.5) if t < t_done else 1.0
        yy = ty + i * 38
        c.rrect(430, yy, 986, yy + 30, 8, (255, 253, 249), 0.95, outline=(238, 228, 214), width=1, oa=0.9)
        if done >= 1:
            c.circle(447, yy + 15, 7.8, GREEN, 1)
            c.icon("check", 441, yy + 9, 11.5, WHITE, 1, 2.4)
        else:
            c.arc(439.5, yy + 7.5, 455, yy + 23, -90, -90 + 320 * running, ACCENT, 1.7, 0.95)
        c.text(466, yy + 15, label, 11.5, INK if done >= 1 else MUTED, "regular", "lm", 1.0)
        if done >= 1:
            c.text(972, yy + 15, "完成", 9.5, GREEN, "medium", "rm", done)

    c.line([(WB_X0, 146), (WB_X0, 962)], LINE, 1, 0.8)
    c.text(WB_X0 + 24, 154, "工作区", 14, INK, "medium", "lt", 1.0)
    c.text(WB_X0 + 24, 178, "竞品调研 · 12 个文件 · 刚刚保存", 10.5, FAINT, "regular", "lt", 0.95)
    for i, tb in enumerate(("文件", "预览")):
        c.text(WB_X0 + 468 + i * 52, 156, tb, 11.5, INK if i else FAINT, "medium" if i else "regular", "lt",
               0.95 if i else 0.7)
    c.line([(WB_X0, 206), (WB_X1, 206)], LINE, 1, 0.7)
    wb_files(c, 1.0, 1.0, "方案.md")
    c.line([(1238, 214), (1238, 962)], LINE, 1, 0.7)

    stage = "doc"
    if t >= b[4] - 0.3:
        stage = "table"
    if t >= b[5] - 0.25:
        stage = "outline"
    if t >= b[6] - 0.2:
        stage = "rewrite"
    if t >= b[7] - 0.2:
        stage = "outline"

    if stage == "doc":
        wb_preview(c, 1.0, seg(t, b[2] + 0.8, b[3] + 2.4) * 10, t)
    elif stage == "table":
        c.text(1266, 244, "对比表.csv", 20, INK, "bold", "lt", 1.0)
        c.text(1266, 276, "6 个维度 · 关键差异已标出", 10.5, FAINT, "regular", "lt", 1.0)
        ui.table_view(c, 1266, 320, 404, seg(t, b[4], b[4] + 1.8) * 5, 1.0, t)
        if t > b[4] + 0.5:
            yy = 358 + ((t * 0.5) % 1) * 180
            c.rrect(1258, yy, 1676, yy + 36, 6, ACCENT, 0.05)
    elif stage == "outline":
        c.text(1266, 244, "汇报大纲.md", 20, INK, "bold", "lt", 1.0)
        c.text(1266, 276, "12 页 · 已套用品牌模板", 10.5, FAINT, "regular", "lt", 1.0)
        for i, it in enumerate(["01  市场概览与趋势", "02  三家竞品拆解", "03  我们的差异与机会", "04  下一步动作与预算"]):
            c.text(1266, 320 + i * 32, it, 11.5, INK if i < 2 else MUTED, "regular", "lt", 1.0)
        for i in range(3):
            x = 1266 + i * 150
            c.rrect(x, 470, x + 132, 554, 5, (252, 247, 240), 1.0, outline=(236, 224, 210), width=1, oa=1.0)
            c.rect(x + 12, 486, x + 12 + 62, 492, (206, 192, 176), 1.0)
            c.rect(x + 12, 504, x + 12 + 96, 512, (232, 222, 208), 1.0)
            c.rect(x + 12, 518, x + 12 + 76, 526, (236, 228, 216), 1.0)
            c.text(x + 66, 540, "P%d" % (i + 1), 9, FAINT, "medium", "mm", 1.0)
    else:
        c.text(1266, 244, "竞品对比方案", 20, INK, "bold", "lt", 1.0)
        c.text(1266, 274, "市场部 · 2026 · 内部", 10.5, FAINT, "regular", "lt", 1.0)
        c.text(1266, 306, "过去两个季度，头部三家份额从 41% 到 37%，", 12, (78, 70, 62), "regular", "lt", 1.0)
        c.text(1266, 328, "中端价格带成为主要增量。", 12, (78, 70, 62), "regular", "lt", 1.0)
        c.rrect(1258, 356, 1706, 416, 7, (255, 240, 220), 1.0)
        c.rect(1258, 356, 1261, 416, ACCENT, 1.0)
        sel = "我们价格带低 23%，渠道少 3 个；上新节奏快一倍，复购率高 5pt。"
        for i, ln in enumerate(c.wrap(sel, 12, 386)):
            c.text(1268, 366 + i * 21, ln, 12, (110, 66, 26), "regular", "lt", 1.0)
        if t > b[6] + 0.25:
            c.panel((1296, 422, 1604, 462), 10, (34, 28, 23), 2, 1.0)
            for i, lb in enumerate(("重写这段", "换个风格", "更短")):
                c.text(1322 + i * 92, 434, lb, 10, (246, 240, 232) if i == 0 else (168, 158, 148),
                       "medium" if i == 0 else "regular", "lt", 1.0)
        if t > b[6] + 1.0:
            k2 = seg(t, b[6] + 1.0, b[6] + 1.4)
            c.rrect(1258, 356, 1706, 416, 7, (232, 244, 232), k2)
            c.rect(1258, 356, 1261, 416, GREEN, k2)
            for i, ln in enumerate(c.wrap("我们价格带低 23%，渠道少 3 个；上新快一倍，复购率高 5pt。", 12, 386)):
                c.text(1268, 366 + i * 21, ln, 12, (48, 92, 56), "regular", "lt", k2)

    if t > b[7] - 0.3:
        ka = seg(t, b[7] - 0.3, b[7] + 0.3)
        for i, (ic, name, kind) in enumerate((("doc", "方案.md", "Markdown"), ("table", "对比表.csv", "表格"),
                                              ("slides", "汇报大纲.md", "演示稿"))):
            k = ka * eo(seg(t, b[7] - 0.3 + i * 0.16, b[7] + 0.15 + i * 0.16))
            if k <= 0:
                continue
            x = 1256 + i * 158
            c.panel((x, 700, x + 146, 820), 12, WHITE, 2, ka * 0.98, outline=(238, 226, 210))
            c.icon(ic, x + 16, 718, 18, ACCENT, k)
            c.text(x + 16, 748, name, 11.5, INK, "medium", "lt", k)
            c.text(x + 16, 770, kind, 9.5, FAINT, "regular", "lt", k)
            c.rrect(x + 16, 790, x + 64, 808, 9, ACCENT, k)
            c.text(x + 40, 799, "打开", 8.5, WHITE, "medium", "mm", k)

    # 镜头：在窗口内横向游走，逐个看清交付物
    crop = crop_at([
        (0, 392, 118, 1078, 972),
        (b[2] + 0.6, 392, 118, 1078, 972),
        (b[3] + 0.6, 1024, 118, 1750, 972),
        (b[4] + 0.4, 1244, 214, 1748, 800),
        (b[5] + 0.4, 1244, 220, 1748, 640),
        (b[6] + 0.4, 1244, 230, 1748, 520),
        (b[7] + 0.2, 1160, 190, 1750, 955),
        (dur, 1090, 160, 1750, 970),
    ], t)
    hero(img, layer, crop, (840, 96, 1960, 1010), skew=-0.028, shadow=112, push=0.01 * seg(t, 0, dur))

    c2 = C(img, Cam(1.0))
    headline(c2, 120, 330, "02 / 交付", ["说清楚，", "落到文件"], "拆任务、读资料、写方案、排大纲，全过程可见。", t, b[0] - 0.2, size=68)

def _skills_row(c, t, b):
    sa = seg(t, b[3] + 0.1, b[3] + 0.7)
    if sa <= 0:
        return
    c.text(840, 790, "技能 · 按需加载", 12, FAINT, "medium", "lt", sa, spacing=2)
    cx = 840
    for i, (ic, name) in enumerate((("mic", "语音播报"), ("video", "抖音素材抓取"), ("doc", "报告模板"))):
        k = sa * eo(seg(t, b[3] + 0.2 + i * 0.14, b[3] + 0.6 + i * 0.14))
        if k <= 0:
            continue
        w = c.tw(name, 13) + 56
        x = cx
        cx += w + 18
        c.panel((x, 820, x + w, 868), 12, WHITE, 2, k, outline=(234, 222, 206))
        c.icon(ic, x + 16, 834, 18, ACCENT, k)
        c.text(x + 42, 844, name, 13, INK, "medium", "lm", k)


# ---------------- 04 专家与技能 ----------------
EXPERTS = [
    ("spark", "AI 助手", "日常推进", ["写文档", "查资料", "跑任务"], "workspaces/ws-20261202"),
    ("clock", "任务管理", "盯进度", ["排优先级", "定时任务", "运行记录"], "tasks/"),
    ("grid", "配置管理", "调能力", ["专家", "技能", "插件"], ".config/opencode/"),
]


def s4_experts(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(6)]
    dur = sc["dur"]
    focus = 0
    for i, tt in enumerate(b[1:4]):
        if t >= tt - 0.2:
            focus = i
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    c = C(layer, Cam(1.0))
    # 标题
    c.text(150, 96, "专家 · 技能", 12, ACCENT, "medium", "lt", 0.9, spacing=2.4)
    c.text(150, 124, "不同的活，交给不同的角色", 40, INK, "medium", "lt", 0.25 + 0.75 * seg(t, 0.0, 0.8))

    # 卡片
    card_w, card_h = 400, 300
    base_y = 300
    for i, (ic, name, tag, chips, path) in enumerate(EXPERTS):
        k = spring(seg(t, b[0] + i * 0.18, b[0] + 0.55 + i * 0.18))
        if k <= 0:
            continue
        on = i == focus
        x = 150 + i * 420 + (0 if on else 0)
        y = base_y + (0 if on else 12) - (1 - k) * 50
        scale_up = 1.0 + 0.03 * (1 if on else 0)
        w = card_w * (scale_up if on else 1.0)
        h = card_h * (scale_up if on else 1.0)
        if on:
            c.panel((x - 2, y - 2, x + w + 2, y + h + 2), 22, ACCENT, 3, 0.06 * k)
        c.panel((x, y, x + w, y + h), 20, WHITE, 3 if on else 2, 0.97 * k,
                outline=ACCENT if on else (238, 228, 214))
        c.circle(x + 46, y + 52, 24, ACCENT, (0.14 if on else 0.08) * k)
        c.icon(ic, x + 34, y + 40, 24, ACCENT, k)
        c.text(x + 86, y + 38, name, 24, INK, "bold", "lt", k)
        c.text(x + 86, y + 70, tag, 11.5, FAINT, "regular", "lt", k)
        for j, ch in enumerate(chips):
            cw = c.tw(ch, 11.5) + 20
            cx = x + 30 + (j % 2) * 0
            cy = y + 118 + j * 34
            c.rrect(x + 30, cy, x + 30 + cw, cy + 26, 8, (252, 246, 238), k, outline=(238, 228, 214), width=1, oa=k)
            c.text(x + 40, cy + 13, ch, 11.5, MUTED, "regular", "lm", k)
        # 目录
        pa = k * seg(t, b[2] + i * 0.2, b[2] + 0.5 + i * 0.2)
        if pa > 0:
            c.line([(x + 28, y + h - 62), (x + w - 28, y + h - 62)], LINE, 1, pa * 0.8)
            c.icon("folder", x + 28, y + h - 48, 14, FAINT, pa * 0.9)
            c.text(x + 48, y + h - 41, path, 9.5, FAINT, "mono", "lm", pa)

    hero(img, layer, (140, 210, 1560, 690), (820, 118, 1880, 950), skew=-0.03, shadow=100,
         push=0.012 * seg(t, 0, dur))
    c2 = C(img, Cam(1.0))
    headline(c2, 120, 330, "03 / 角色", ["不同的活", "不同的专家"], "专家、技能、目录各自独立，互不打扰。", t, b[0] - 0.3, size=66)
    _skills_row(c2, t, b)


# ---------------- 05 插件与执行 ----------------
def s5_connect(img, t, sc):
    img.alpha_composite(viz.bg_dark())
    b = [beat(sc, i) for i in range(5)]
    dur = sc["dur"]
    cam = cam_at([(0, 1.0, 960, 540), (b[1], 1.03, 930, 535), (b[2], 1.0, 940, 540),
                  (b[3], 1.04, 980, 540), (dur, 1.0, 960, 540)], t)
    c = C(img, cam)
    c.glow(240, 880, 460, (110, 58, 22), 55)
    c.glow(1600, 180, 380, (90, 48, 18), 40)

    hub = (430, 520)
    nodes = [("db", "数据库", 800, 250), ("branch", "内部系统", 820, 640), ("plug", "第三方服务", 470, 850)]
    # 连线
    for i, (ic, name, x, y) in enumerate(nodes):
        k = seg(t, b[1] + i * 0.2, b[1] + 0.65 + i * 0.2)
        if k <= 0:
            continue
        pts = viz.bezier((hub[0] + 60, hub[1] - 20), (hub[0] + 170, hub[1] - 40), (x - 140, y + 10), (x - 30, y))
        c.line(pts, (150, 98, 58), 1.3, 0.5 * k)
        pr = (t * 0.5 + i * 0.27) % 1
        idx = int(pr * (len(pts) - 1))
        c.circle(pts[idx][0], pts[idx][1], 2.8, ACCENT, 0.85 * k)
    # 连到终端
    tk = seg(t, b[2] + 0.1, b[2] + 0.7)
    if tk > 0:
        pts = viz.bezier((hub[0] + 70, hub[1]), (hub[0] + 260, hub[1] - 30), (900, 430), (1010, 430))
        c.line(pts, (150, 98, 58), 1.3, 0.45 * tk)
        pr = (t * 0.7) % 1
        idx = int(pr * (len(pts) - 1))
        c.circle(pts[idx][0], pts[idx][1], 3, ACCENT, 0.9 * tk)

    # 中心
    hk = spring(seg(t, 0.2, 0.9))
    c.glow(hub[0], hub[1], 160, ACCENT, 80)
    c.circle(hub[0], hub[1], 72, (30, 23, 18), hk)
    c.rrect(hub[0] - 72, hub[1] - 72, hub[0] + 72, hub[1] + 72, 72, None, 0, outline=(126, 76, 38), width=1.3, oa=hk)
    c.circle(hub[0], hub[1], 15, ACCENT, hk)
    c.text(hub[0], hub[1] + 96, "橙子 AI", 19, (236, 220, 202), "medium", "mt", hk)
    c.text(hub[0], hub[1] + 126, "工具在手边，流程不搬家", 11, (152, 130, 110), "regular", "mt", hk)

    for i, (ic, name, x, y) in enumerate(nodes):
        k = seg(t, b[1] + 0.12 + i * 0.2, b[1] + 0.55 + i * 0.2)
        if k <= 0:
            continue
        c.circle(x, y, 32, (26, 20, 16), k)
        c.rrect(x - 32, y - 32, x + 32, y + 32, 32, None, 0, outline=(96, 62, 36), width=1.2, oa=k)
        c.icon(ic, x - 10, y - 10, 20, ACCENT, k)
        c.text(x, y + 44, name, 11, (188, 168, 148), "regular", "mt", k)

    # 终端
    ta = spring(seg(t, b[2] + 0.1, b[2] + 0.7))
    if ta > 0:
        lines = [("cmd", "bun run task:report --week 48"), ("", "读取 tasks/week-48.json …"),
                 ("err", "TypeError: rows.map is not a function"),
                 ("", "定位 tasks/report.ts:42，已修复"),
                 ("cmd", "bun run task:report --week 48"), ("ok", "已生成 report.md · 24 页"),
                 ("ok", "已归档到 工作区/周报")]
        ui.terminal(c, 1010, 250, 690, 368, lines, seg(t, b[2] + 0.4, b[3] + 2.4) * len(lines), ta)
    c5 = C(img, Cam(1.0))
    c5.line([(120, 150), (120 + 34 * eo(seg(t, 0.2, 0.7)), 150)], ACCENT, 2.4, 1)
    c5.text(166, 140, "04 / 连接", 13, ACCENT, "medium", "lt", 1, spacing=1.6)
    c5.text(120, 186, "把手边的工具", 44, (240, 230, 218), "bold", "lt", seg(t, 0.25, 0.8), spacing=1.5)
    c5.text(120, 246, "接进同一条链路", 44, (240, 230, 218), "bold", "lt", seg(t, 0.35, 0.9), spacing=1.5)

    if t > b[4]:
        k = seg(t, b[4], b[4] + 0.6)
        c.rect(1010, 664, 1010 + 34 * k, 667, ACCENT, 1)
        c.text(1010, 686, "你看到的是一次对话，背后是一整条执行链路。", 15, (214, 196, 176), "light", "lt", k)


# ---------------- 06 定时任务 ----------------
def clock_face(c, x, y, r, t, b, a=1.0):
    c.circle(x, y, r, (255, 253, 249), a * 0.98)
    c.circle(x, y, r, None) if False else None
    c.rrect(x - r, y - r, x + r, y + r, r, None, 0, outline=(236, 224, 210), width=1.6, oa=a)
    for i in range(12):
        ang = math.pi / 6 * i
        r1 = r - (18 if i % 3 == 0 else 12)
        c.line([(x + math.cos(ang) * r1, y + math.sin(ang) * r1),
                (x + math.cos(ang) * (r - 6), y + math.sin(ang) * (r - 6))], (206, 192, 176), 2 if i % 3 == 0 else 1, a)
    # 指针拨到 9:00
    p = eio(seg(t, b[1] - 0.4, b[1] + 1.4))
    hx = x + math.cos(-math.pi / 2 + math.pi * 2 * (9 / 12) * p) * r * 0.42
    hy = y + math.sin(-math.pi / 2 + math.pi * 2 * (9 / 12) * p) * r * 0.42
    c.line([(x, y), (hx, hy)], INK, 4.2, a)
    c.line([(x, y), (x, y - r * 0.68)], INK, 2.4, a)
    c.circle(x, y, 6, ACCENT, a)
    c.text(x, y + r + 26, "09:00", 26, INK, "mono", "mt", a)


def s6_schedule(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(5)]
    dur = sc["dur"]
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    c = C(layer, Cam(1.0))
    c.text(150, 96, "定时任务", 12, ACCENT, "medium", "lt", 0.9, spacing=2.4)
    c.text(150, 124, "到点，它自己会做", 40, INK, "medium", "lt", 0.25 + 0.75 * seg(t, 0.0, 0.8))

    ca = spring(seg(t, 0.3, 1.1))
    c.panel((150, 240, 470, 660), 24, WHITE, 2, ca, outline=(238, 226, 210))
    clock_face(c, 310, 420, 110, t, b, ca)

    # 计划卡
    for i, (name, cron, desc) in enumerate([("数据巡检", "每天 09:00", "抓取竞品页 · 生成日报"),
                                            ("周报生成", "每周五 17:30", "汇总数据 · 输出周报")]):
        k = spring(seg(t, b[1] + i * 0.25, b[1] + 0.7 + i * 0.25))
        if k <= 0:
            continue
        y = 250 + i * 140
        x = 520
        c.panel((x, y, x + 630, y + 118), 18, WHITE, 2, k, outline=(238, 226, 210))
        c.circle(x + 44, y + 44, 20, ACCENT, 0.12 * k)
        c.icon("clock" if i == 0 else "calendar", x + 34, y + 34, 20, ACCENT, k)
        c.text(x + 80, y + 28, name, 19, INK, "medium", "lt", k)
        c.text(x + 80, y + 56, desc, 11.5, FAINT, "regular", "lt", k)
        c.rrect(x + 484, y + 28, x + 596, y + 60, 16, (255, 240, 222), k)
        c.text(x + 540, y + 44, cron, 11, (150, 88, 34), "medium", "mm", k)
        # 下一次
        c.text(x + 80, y + 86, "下次自动运行 · 无需值守", 10.5, FAINT, "regular", "lt", k * 0.9)

    # 到点触发
    if t > b[2] - 0.2:
        k = spring(seg(t, b[2] - 0.1, b[2] + 0.4))
        ui.toast(c, 1190, 250, 372, "09:00 任务已触发", "数据巡检 · 正在运行", k, ACCENT, "play")
        # 进度
        pk = clamp((t - b[2]) / 3.2)
        c.text(520, 508, "运行中  %d%%" % int(pk * 100), 10.5, MUTED, "medium", "lt", k)
        c.rrect(520, 528, 1150, 534, 3, (238, 228, 214), k)
        c.rrect(520, 528, 520 + 630 * pk, 534, 3, ACCENT, k)

    # 运行记录
    if t > b[3] - 0.2:
        ta = seg(t, b[3] - 0.2, b[3] + 0.4)
        recs = [("09:00:02", "数据巡检", "成功", GREEN), ("09:00:41", "生成日报", "成功", GREEN),
                ("09:01:05", "推送摘要", "成功", GREEN)]
        c.panel((520, 566, 1150, 726), 18, WHITE, 2, ta, outline=(238, 226, 210))
        c.text(546, 586, "运行记录", 13, INK, "medium", "lt", ta)
        c.text(1124, 588, "今天 3 次", 9.5, FAINT, "regular", "rt", ta)
        for i, (tm, name, state, col) in enumerate(recs):
            k = ta * eo(seg(t, b[3] + 0.2 + i * 0.2, b[3] + 0.6 + i * 0.2))
            if k <= 0:
                continue
            y = 616 + i * 34
            c.text(546, y, tm, 10, FAINT, "mono", "lt", k)
            c.text(630, y, name, 11.5, INK, "regular", "lt", k)
            c.circle(1040, y + 7, 3, col, k)
            c.text(1054, y, state, 10, col, "medium", "lt", k)

    # 语音播报
    if t > b[4] - 0.3:
        va = spring(seg(t, b[4] - 0.3, b[4] + 0.4))
        c.panel((1190, 330, 1562, 560), 18, (32, 26, 21), 2, va)
        c.circle(1226, 372, 17, ACCENT, va)
        c.icon("mic", 1216, 362, 20, WHITE, va, 2.0)
        c.text(1254, 360, "语音播报", 12, (232, 218, 202), "medium", "lt", va)
        c.text(1254, 382, "本地合成 · 不上传", 9.5, (146, 130, 116), "regular", "lt", va * 0.9)
        ui.waveform(c, 1214, 420, 320, 56, t, va, ACCENT, 44, 0.9)
        c.text(1214, 500, "「周报已生成，本周新增 3 个竞品页」", 10.5, (190, 172, 156), "regular", "lt", va * 0.9)

    hero(img, layer, (140, 210, 1560, 760), (820, 118, 1880, 950), skew=-0.028, shadow=100,
         push=0.012 * seg(t, 0, dur))
    c2 = C(img, Cam(1.0))
    headline(c2, 120, 330, "05 / 到点", ["到点，", "它自己会做"], "定时任务自动跑，运行记录一条条留着。", t, b[0] - 0.3, size=66)


# ---------------- 07 素材与本地 ----------------
def s7_assets(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(5)]
    dur = sc["dur"]
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    c = C(layer, Cam(1.0))
    c.text(150, 96, "全格式", 12, ACCENT, "medium", "lt", 0.9, spacing=2.4)
    c.text(150, 124, "你能想到的，它都能接", 40, INK, "medium", "lt", 0.25 + 0.75 * seg(t, 0.0, 0.8))

    kinds = [("doc", "合同.docx", "文档"), ("table", "数据.xlsx", "表格"), ("slides", "汇报.pptx", "演示稿"),
             ("image", "封面.png", "图片"), ("video", "短片.mp4", "视频")]
    for i, (ic, name, kind) in enumerate(kinds):
        k = spring(seg(t, b[0] + 0.25 + i * 0.16, b[0] + 0.7 + i * 0.16))
        if k <= 0:
            continue
        x = 150 + i * 202
        y = 300 - (1 - k) * 46
        c.panel((x, y, x + 182, y + 250), 16, WHITE, 2, k * 0.97, outline=(238, 226, 210))
        c.rrect(x + 20, y + 20, x + 88, y + 76, 11, ACCENT, 0.10 * k)
        c.icon(ic, x + 38, y + 34, 30, ACCENT, k)
        c.text(x + 20, y + 106, name, 15, INK, "medium", "lt", k)
        c.text(x + 20, y + 132, kind, 10.5, FAINT, "regular", "lt", k)
        c.line([(x + 20, y + 168), (x + 140, y + 168)], LINE, 1, k * 0.7)
        c.text(x + 20, y + 184, "可直接打开", 9.5, FAINT, "regular", "lt", k * 0.9)
        c.text(x + 20, y + 208, "支持编辑", 9.5, ACCENT, "regular", "lt", k * 0.75)

    # 格式补充
    fa = seg(t, b[1] + 0.9, b[1] + 1.5)
    if fa > 0:
        c.text(150, 576, "另外还支持", 11, FAINT, "medium", "lt", fa, spacing=2)
        for i, name in enumerate(("PDF", "CSV", "音频", "网页", "Markdown")):
            k = fa * eo(seg(t, b[1] + 1.0 + i * 0.1, b[1] + 1.4 + i * 0.1))
            if k <= 0:
                continue
            w = c.tw(name, 11) + 26
            x = 150 + i * 118
            c.rrect(x, 600, x + w, 634, 17, (255, 253, 249), k, outline=(236, 224, 210), width=1, oa=k)
            c.text(x + w / 2, 617, name, 11, MUTED, "medium", "mm", k)

    # 抖音链接 → 三件产物
    if t > b[2] - 0.3:
        ka = spring(seg(t, b[2] - 0.2, b[2] + 0.5))
        x, y = 1120, 300
        c.panel((x, y, x + 420, y + 230), 20, WHITE, 3, ka, outline=ACCENT)
        c.rrect(x + 24, y + 24, x + 148, y + 148, 12, (32, 27, 23), ka)
        c.circle(x + 86, y + 86, 22, ACCENT, ka)
        c.icon("play", x + 76, y + 76, 20, WHITE, ka, 2.0)
        c.text(x + 168, y + 34, "抖音链接", 15, INK, "medium", "lt", ka)
        c.text(x + 168, y + 62, "v.douyin.com/ 4Xk2…", 10.5, FAINT, "mono", "lt", ka)
        c.text(x + 168, y + 92, "自动解析 · 下载 · 转写", 10.5, MUTED, "regular", "lt", ka * 0.9)
        c.rrect(x + 168, y + 122, x + 268, y + 152, 15, ACCENT, ka)
        c.text(x + 218, y + 137, "解析", 10.5, WHITE, "medium", "mm", ka)
        # 三件产物
        outs = [("doc", "口播脚本"), ("image", "视频封面"), ("folder", "素材归档")]
        for i, (ic, name) in enumerate(outs):
            k = ka * eo(seg(t, b[2] + 0.5 + i * 0.22, b[2] + 0.9 + i * 0.22))
            if k <= 0:
                continue
            xx = x + 24 + i * 132
            yy = y + 176
            c.rrect(xx, yy, xx + 118, yy + 44, 10, (255, 244, 230), k, outline=(240, 214, 186), width=1, oa=k)
            c.icon(ic, xx + 10, yy + 12, 18, ACCENT, k)
            c.text(xx + 34, yy + 22, name, 10, (140, 88, 40), "medium", "lm", k)

    # 本地目录
    if t > b[3] - 0.2:
        la = seg(t, b[3] - 0.2, b[3] + 0.5)
        c.panel((150, 690, 1520, 800), 18, (255, 253, 249), 2, la, outline=(236, 224, 210))
        c.icon("folder", 178, 726, 24, ACCENT, la)
        c.text(214, 714, "所有产物都留在项目目录", 15, INK, "medium", "lt", la)
        ui.term_text(c, 214, 740, "/Users/…/workspaces/ws-20261202-023548-ed9b/竞品调研/", 11, FAINT, la)
        c.rrect(1276, 716, 1500, 760, 12, (232, 246, 236), la)
        c.circle(1312, 738, 4, GREEN, la)
        c.text(1312, 732, "本地运行 · 数据不出设备", 11, (52, 120, 82), "medium", "lt", la)

    hero(img, layer, (140, 230, 1560, 820), (820, 118, 1880, 950), skew=-0.028, shadow=100,
         push=0.012 * seg(t, 0, dur))
    c2 = C(img, Cam(1.0))
    headline(c2, 120, 330, "06 / 全格式", ["什么都能接", "什么都能出"], "文档、表格、演示、音视频，连一条抖音链接也能拆。", t, b[0] - 0.3, size=62)


# ---------------- 08 收尾 ----------------
def s8_outro(img, t, sc):
    img.alpha_composite(viz.bg_dark())
    b = [beat(sc, i) for i in range(4)]
    dur = sc["dur"]
    cam = cam_at([(0, 1.0, 960, 540), (dur, 1.05, 960, 540)], t)
    c = C(img, cam)
    c.glow(960, 470, 420, (120, 62, 22), 60 + 20 * math.sin(t * 1.2))

    k = spring(seg(t, 0.3, 1.1))
    # logo
    c.circle(960, 350, 62, ACCENT, 0.07 * k)
    c.rrect(922, 312, 998, 388, 20, ACCENT, k)
    c.circle(946, 336, 10, ACCENT_HI, k)
    c.text(960, 420, "橙子 AI", 96, (250, 242, 232), "bold", "mt", k, spacing=6)
    c.line([(760, 500), (760 + 110 * k, 500)], ACCENT, 2, k)

    s1 = seg(t, b[1] - 0.1, b[1] + 0.8)
    c.text(960, 545, "把今天的事交给它", 38, (232, 216, 200), "light", "mt", s1, spacing=3)
    s2 = seg(t, b[2] - 0.1, b[2] + 0.8)
    c.text(960, 640, "文档 · 数据 · 方案 · 代码 · 自动化", 16, (168, 148, 130), "regular", "mt", s2, spacing=2)

    # 尾段：点赞关注卡
    ka = eo(seg(t, b[2] - 0.3, b[2] + 0.5))
    if ka > 0.01:
        c.rrect(0, 0, W, H, 0, (250, 246, 238), ka)
        for gx in range(0, W, 90):
            c.line([(gx, 0), (gx, H)], (238, 230, 218), 1, 0.5 * ka)
        for gy in range(0, H, 90):
            c.line([(0, gy), (W, gy)], (238, 230, 218), 1, 0.5 * ka)
        c.text(300, 330, "点赞", 150, (232, 158, 106), "serif", "lt", ka, spacing=16)
        c.text(620, 330, "关注", 150, (232, 158, 106), "serif", "lt", ka, spacing=16)
        c.circle(960, 700, 92, WHITE, ka)
        c.circle(960, 700, 86, (250, 240, 226), ka)
        c.circle(960, 700, 34, ACCENT, ka)
        c.circle(949, 689, 12, ACCENT_HI, ka)
        c.text(960, 812, "橙子 AI", 34, INK, "serif", "mt", ka, spacing=5)
        c.text(960, 862, "你的 AI 工作搭子", 18, MUTED, "regular", "mt", ka, spacing=2)
        c.text(960, 950, "感谢支持，下期再见", 34, (150, 140, 130), "serif", "mt", ka, spacing=0)


# ---------------- 07 一天 ----------------
DAY = [
    ("09:30", "doc", "方案.md", "竞品调研整理成 12 页方案", "可直接讲"),
    ("11:00", "table", "周报.pdf", "数据图表自动生成，一页对齐", "已归档"),
    ("14:00", "video", "抖音拆解", "一条链接拆成脚本、封面、素材", "3 个产物"),
    ("17:00", "slides", "复盘数据", "本周 12 次运行，结论先给", "已同步"),
]


def s9_case(img, t, sc):
    img.alpha_composite(viz.bg_light())
    b = [beat(sc, i) for i in range(len(sc["lines"]))]
    dur = sc["dur"]
    c = C(img, Cam(1.0))
    c.glow(1560, 760, 420, ACCENT, 34)

    # 当前事件
    idx = 0
    for i in range(len(DAY)):
        if t >= b[i + 1] - 0.1:
            idx = i

    # 卡片：逐条切换
    for j in range(len(DAY)):
        t0 = b[j + 1]
        t1 = b[j + 2] if j + 2 < len(b) else dur
        if t < t0 - 0.2 or t > t1 + 0.25:
            continue
        k_in = spring(seg(t, t0 - 0.1, t0 + 0.5))
        k_out = 1 - seg(t, t1 - 0.12, t1 + 0.18)
        k = k_in * k_out
        if k <= 0.02:
            continue
        tm, ic, name, desc, chip_txt = DAY[j]
        dx = (1 - k_in) * 70
        x, y = 880 + dx, 250
        w, h = 840, 380
        c.shadow((x, y, x + w, y + h), 20, 3, k * 0.5)
        c.rrect(x, y, x + w, y + h, 20, WHITE, 0.98 * k, outline=(234, 222, 206), width=1, oa=k)
        c.circle(x + 44, y + 44, 22, ACCENT, 0.13 * k)
        c.icon(ic, x + 32, y + 32, 24, ACCENT, k)
        c.text(x + 80, y + 28, tm, 14, ACCENT, "medium", "lt", k)
        c.text(x + 80, y + 52, name, 30, INK, "bold", "lt", k)
        c.text(x + 42, y + 118, desc, 15, MUTED, "regular", "lt", k)
        cw = c.tw(chip_txt, 11.5) + 26
        c.rrect(x + 42, y + 164, x + 42 + cw, y + 192, 14, (232, 246, 236), k)
        c.text(x + 42 + cw / 2, y + 178, chip_txt, 11.5, (52, 120, 82), "medium", "mm", k)
        # 缩略示意
        c.rrect(x + 500, y + 110, x + w - 42, y + h - 42, 12, (252, 247, 240), k, outline=(238, 226, 210), width=1, oa=k)
        for r in range(3):
            c.rect(x + 522, y + 142 + r * 40, x + 522 + (250 - r * 40), y + 150 + r * 40, (230, 218, 202), k * 0.9)
        c.rect(x + 522, y + 262, x + 700, y + 300, ACCENT, 0.10 * k)

    # 时间刻度
    ty = 760
    c.line([(880, ty), (1720, ty)], (212, 198, 182), 1.6, 0.9)
    for i, (tm, *_rest) in enumerate(DAY):
        px = 900 + i * 250
        on = i == idx
        c.circle(px, ty, 7 if on else 4.5, ACCENT if on else (206, 192, 176), 1 if on else 0.9)
        c.text(px, ty + 18, tm, 11.5, ACCENT if on else FAINT, "medium" if on else "regular", "mt", 1)
        if on:
            c.text(px, ty + 44, "正在处理", 9.5, FAINT, "regular", "mt", 0.85)

    c2 = C(img, Cam(1.0))
    headline(c2, 120, 330, "07 / 一天", ["从九点", "到五点"], "调研、周报、素材、复盘，一条流水线走完。", t, b[0] - 0.5, size=66)
