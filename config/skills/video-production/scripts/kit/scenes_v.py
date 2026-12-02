"""竖屏 9:16 场景：顶部大字 + 移动端界面。"""
import math

from PIL import Image, ImageDraw

import ui
import viz
from scenes import C
from viz import (ACCENT, ACCENT_HI, ACCENT_SOFT, DARK, FAINT, GREEN, INK, LINE, MUTED, RED, WHITE,
                 clamp, eio, eo, lerp, seg, spring)

W, H = 1080, 1920
BG = (247, 242, 234)


def beat(sc, i):
    lines = sc["lines"]
    if i < len(lines):
        return lines[i].get("rel", 0.0)
    return sc["dur"]


_PBG = {}


def portrait_bg(dark=False):
    """1080x1920 竖屏背景（viz.bg 是 16:9，不能直接复用）。"""
    if dark in _PBG:
        return _PBG[dark].copy()
    import numpy as np
    w, h = W, H
    ys, xs = np.mgrid[0:h, 0:w]
    base = np.zeros((h, w, 3), np.float32)
    if dark:
        base[:, :] = (17, 13, 10)
        glows = [(0.75, 0.22, 0.55, 0.55, (120, 62, 24)), (0.2, 0.85, 0.5, 0.5, (90, 46, 18))]
    else:
        base[:, :] = (247, 242, 234)
        glows = [(0.95, 0.06, 0.55, 0.35, (255, 196, 140)), (0.05, 1.0, 0.6, 0.4, (252, 232, 210))]
    for cx, cy, rx, ry, tint in glows:
        d = ((xs - cx * w) / (rx * w)) ** 2 + ((ys - cy * h) / (ry * h)) ** 2
        g = np.exp(-d * 2.1)
        base += g[..., None] * np.array(tint, np.float32) * (0.9 if dark else 0.55)
    img = Image.fromarray(np.clip(base, 0, 255).astype("uint8"), "RGB").convert("RGBA")
    _PBG[dark] = img
    return img.copy()


def bg(c, dark=False, glow=True):
    c.img.alpha_composite(portrait_bg(dark))
    if glow:
        c.glow(900 if not dark else 800, 1300, 520, ACCENT, 40 if dark else 26)


def vhead(c, idx, lines, sub, t, t0, size=62, dark=False, a=1.0):
    col = (245, 236, 224) if dark else INK
    sub_col = (196, 178, 160) if dark else MUTED
    c.line([(72, 150), (72 + 30 * eo(seg(t, t0, t0 + 0.5)), 150)], ACCENT, 3, a)
    c.text(112, 138, idx, 17, ACCENT, "medium", "lt", a, spacing=1.6)
    y = 186
    for i, ln in enumerate(lines):
        k = eo(seg(t, t0 + 0.1 + i * 0.16, t0 + 0.55 + i * 0.16))
        if k <= 0:
            continue
        n = max(1, int(len(ln) * k))
        c.text(72, y + i * size * 1.16, ln[:n], size, col, "serif", "lt", a, spacing=2)
    y2 = y + len(lines) * size * 1.16 + 24
    ks = eo(seg(t, t0 + 0.45, t0 + 1.1))
    if ks > 0:
        c.text(72, y2, sub, 26, sub_col, "regular", "lt", a * ks)


def screen(c, t, y=520, h=1400, r=36, a=1.0, fill=(255, 253, 249), dark=False):
    c.shadow((40, y, W - 40, y + h), r, 3, a * 0.7)
    c.rrect(40, y, W - 40, y + h, r, fill if not dark else (26, 21, 18), a, outline=(236, 226, 212), width=1, oa=a)
    # 顶部把手
    c.rrect(W / 2 - 44, y + 16, W / 2 + 44, y + 22, 3, (226, 214, 200) if not dark else (70, 58, 48), a * 0.9)


def nav_bar(c, y, title, sub, a=1.0, dark=False):
    col = WHITE if dark else INK
    c.text(88, y + 56, title, 30, col, "medium", "lt", a)
    c.text(88, y + 96, sub, 18, (170, 152, 136) if dark else FAINT, "regular", "lt", a)
    c.line([(72, y + 132), (W - 72, y + 132)], LINE if not dark else (60, 50, 42), 1, a * 0.7)


def bubble(c, y, text, a=1.0, me=False, size=24):
    lines = c.wrap(text, size, 560 if me else 820)
    h = len(lines) * size * 1.55 + 34
    if me:
        x1 = W - 88
        x0 = x1 - (max(c.tw(l, size) for l in lines) + 56)
        c.rrect(x0, y, x1, y + h, 20, (222, 112, 26), 0.95 * a)
        col = (255, 250, 244)
    else:
        x0, x1 = 88, W - 88
        c.rrect(x0, y, x1, y + h, 20, (255, 255, 255), a, outline=(238, 226, 210), width=1, oa=a)
        col = INK
    for i, ln in enumerate(lines):
        c.text(x0 + 28, y + 18 + i * size * 1.55, ln, size, col, "regular", "lt", a)
    return y + h + 20


def row_task(c, y, label, done, running=0.0, a=1.0):
    c.rrect(88, y, W - 88, y + 62, 14, WHITE, a, outline=(238, 228, 214), width=1, oa=a)
    cx = 116
    if done >= 1:
        c.circle(cx, y + 31, 14, GREEN, a)
        ui.icon(c, "check", cx - 9, y + 22, 18, WHITE, a, 2.6)
    else:
        c.arc(cx - 13, y + 18, cx + 13, y + 44, -90, -90 + 320 * running, ACCENT, 2.4, a)
    c.text(152, y + 31, label, 23, INK if done >= 1 else MUTED, "regular", "lm", a)
    if done >= 1:
        c.text(W - 112, y + 31, "完成", 18, GREEN, "medium", "rm", a)
    return y + 74


def files_card(c, x, y, w, h, name, kind, a=1.0):
    c.panel((x, y, x + w, y + h), 18, WHITE, 2, a, outline=(238, 226, 210))
    ui.icon(c, kind, x + 26, y + 24, 30, ACCENT, a)
    c.text(x + 26, y + 70, name, 24, INK, "medium", "lt", a)
    c.text(x + 26, y + 104, "已保存", 18, FAINT, "regular", "lt", a * 0.9)


# ---------------- 01 钩子 ----------------
def s1_hook(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c, dark=True)
    b = [beat(sc, i) for i in range(6)]

    # 卡片：进入后随"工具太多"逐张退场
    out = eo(seg(t, b[4] - 0.35, b[4] + 0.55))
    cards = [("邮件 · 12 封未读", 0), ("Q3 渠道数据.xlsx", 1), ("调研速记.md", 2),
             ("群消息 · 3 个未回", 3), ("run_script.py", 4), ("汇报 v3 副本.pptx", 5)]
    for i, (label, idx) in enumerate(cards):
        k = spring(seg(t, 0.5 + i * 0.55, 1.1 + i * 0.55))
        k = k * (1 - out)
        if k <= 0.01:
            continue
        y = 300 + idx * 220 - (t * 26) % 220 - out * 40 * (idx % 3)
        x = 90 + (i % 2) * 60
        w = 720
        c.shadow((x, y, x + w, y + 150), 18, 2, 0.45 * k)
        c.rrect(x, y, x + w, y + 150, 18, (250, 245, 238), 0.94 * k, outline=(228, 210, 190), width=1, oa=k)
        c.text(x + 28, y + 26, label, 26, (70, 60, 52), "medium", "lt", k)
        for r in range(3):
            c.rect(x + 28, y + 74 + r * 22, x + 28 + (520 - r * 120), y + 84 + r * 22, (226, 214, 198), k * 0.8)

    # 17 计数：随卡片一起退场
    ck = 1 - out
    if t > b[3] and ck > 0.01:
        k = eo(seg(t, b[3], b[3] + 1.6)) * ck
        c.text(72, 1300, "%02d" % int(k / max(0.01, ck) * 17), 260, (255, 150, 70), "black", "lt", 0.92 * k)
        c.text(80, 1600, "个窗口同时开着", 30, (210, 186, 164), "regular", "lt", 0.9 * k)

    # 大字：从下方升入，铺满画面
    ink = eo(seg(t, b[4] - 0.1, b[4] + 0.5))
    outk = 1 - eio(seg(t, b[5] + 0.35, b[5] + 0.95))
    if ink > 0 and outk > 0:
        a1 = ink * outk
        dy = (1 - ink) * 46 - (1 - outk) * 30
        # 柔和压暗：中间深、四周浅
        for i in range(9):
            c.rrect(0, 380 + i * 40, W, 1200 - i * 40, 0, (12, 9, 7), 0.055 * a1)
        c.text(72, 640 + dy, "工具太多，", 66, (250, 242, 232), "serif", "lt", a1, spacing=2)
        c.text(72, 730 + dy, "工作本来是连着的。", 66, (250, 242, 232), "serif", "lt", a1, spacing=2)
        c.line([(76, 840 + dy), (76 + 120 * ink, 840 + dy)], ACCENT, 3, a1)

    # 光点：缩放进入
    if t > b[5] - 0.45:
        k = spring(seg(t, b[5] - 0.45, b[5] + 0.35))
        c.glow(W / 2, 900, 200 + 50 * (1 - k), ACCENT, int(90 * k))
        c.circle(W / 2, 900, 22 * (0.5 + 0.5 * k), ACCENT, k)
        c.circle(W / 2, 900, 40 * k, ACCENT, 0.10 * k)
        c.text(W / 2, 1000, "如果有一个 AI", 40, (240, 228, 214), "light", "mt", 0.9 * k, spacing=6)
        # 光点展开成一块屏幕：窗口碎片向中心收拢
        g = eo(seg(t, b[5] + 0.5, b[5] + 2.6))
        if g > 0:
            bw, bh = 120 + 600 * g, 180 + 880 * g
            c.rrect(W / 2 - bw / 2, 960 - bh / 2, W / 2 + bw / 2, 960 + bh / 2, 26 + 18 * g,
                    (255, 250, 242), 0.05 + 0.06 * g, outline=(255, 226, 196), width=1.4, oa=0.5 * g)
            if g > 0.35:
                ka = (g - 0.35) / 0.65
                for r in range(4):
                    c.rect(W / 2 - bw / 2 + 70, 960 - bh / 2 + 140 + r * 90,
                           W / 2 - bw / 2 + 70 + (bw - 160) * (0.9 - r * 0.14),
                           960 - bh / 2 + 148 + r * 90, (255, 250, 242), 0.06 * ka)
            for i in range(6):
                a0 = i * math.pi / 3 + t * 0.35
                rr = (1 - g) * (420 + i * 26) + 30
                sx, sy = W / 2 + math.cos(a0) * rr, 960 + math.sin(a0) * rr * 0.9
                sw = 90 * (1 - 0.6 * g)
                c.rrect(sx - sw / 2, sy - sw * 0.32, sx + sw / 2, sy + sw * 0.32, 8,
                        (250, 244, 236), 0.16 * (1 - g) * k)


# ---------------- 02 亮相 ----------------
def s2_reveal(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(5)]
    vhead(c, "01 / 同屏", ["不只是", "聊天窗口"], "左边对话，右边工作区", t, b[0] - 0.2, 66)

    k = spring(seg(t, b[0] - 0.2, b[0] + 0.6))
    y = 520 + (1 - k) * 80
    screen(c, t, y, 1400, 36, k)
    nav_bar(c, y, "竞品资料 → 对比方案", "AI 助手 · DeepSeek V4", k)

    yy = y + 170
    ka = 1 - seg(t, b[3] - 0.45, b[3] - 0.05)
    if t > b[1] and ka > 0.02:
        c.text(88, yy, "早上好，小周。", 34, INK, "medium", "lt", k * ka)
        yy += 50
        c.text(88, yy, "今天先做竞品，还是先出周报？", 30, MUTED, "regular", "lt", k * ka * 0.95)
        yy += 66
        for i, s in enumerate(["整理竞品资料", "生成周报", "跑一遍数据巡检"]):
            kk = k * ka * eo(seg(t, b[1] + 0.2 + i * 0.12, b[1] + 0.55 + i * 0.12))
            if kk <= 0:
                continue
            w = c.tw(s, 22) + 44
            c.rrect(88, yy, 88 + w, yy + 56, 28, WHITE, kk, outline=(236, 224, 210), width=1, oa=kk)
            c.text(110, yy + 28, s, 22, MUTED, "medium", "lm", kk)
            yy += 68

    if t > b[2]:
        kk = k * seg(t, b[2], b[2] + 0.3)
        typed = "把这三份竞品资料整理成对比方案，再做一份汇报大纲"
        n = int(len(typed) * seg(t, b[2] + 0.2, b[3] - 0.3))
        cy = y + 1230
        c.rrect(72, cy, W - 72, cy + 96, 24, (252, 248, 242), kk, outline=(232, 220, 206), width=1.2, oa=kk)
        c.text(100, cy + 26, typed[:n] or "说清楚要做什么…", 24, INK if n else FAINT, "regular", "lt", kk)
        c.circle(W - 128, cy + 52, 30, ACCENT, kk)
        c.line([(W - 128, cy + 60), (W - 128, cy + 42)], WHITE, 2.6, kk)
        c.line([(W - 138, cy + 50), (W - 128, cy + 40), (W - 118, cy + 50)], WHITE, 2.6, kk)

    if t > b[3]:
        kb = k * seg(t, b[3], b[3] + 0.4)
        by = y + 170
        by = bubble(c, by, "把这三份竞品资料整理成对比方案，再做一份汇报大纲。", kb, me=True, size=22)
        c.circle(114, by + 22, 18, ACCENT, kb)
        c.text(144, by + 22, "橙子", 20, MUTED, "medium", "lm", kb)
        by += 46
        c.text(88, by, "收到。我先读资料，再做对比，最后出方案。", 22, INK, "regular", "lt", kb)
        by += 48
        for i, label in enumerate(["读取三份竞品资料", "提取差异，生成对比表", "写方案与汇报大纲"]):
            if t < b[3] + 0.6 + i * 0.5:
                continue
            by = row_task(c, by, label, 1.0 if t > b[3] + 1.4 + i * 0.5 else 0.0,
                          clamp((t - b[3] - 0.6 - i * 0.5) / 1.2), kb)
        # 底部：产物提示
        if t > b[4] - 0.2:
            kf = kb * eo(seg(t, b[4] - 0.2, b[4] + 0.4))
            fy = y + 880
            c.text(88, fy, "已写入工作区", 20, FAINT, "medium", "lt", kf)
            cx = 88
            for i, nm in enumerate(["方案.md", "对比表.csv", "汇报大纲.md"]):
                kk2 = kf * eo(seg(t, b[4] + i * 0.12, b[4] + 0.35 + i * 0.12))
                w = c.tw(nm, 20) + 40
                if kk2 > 0:
                    c.rrect(cx, fy + 40, cx + w, fy + 92, 16, WHITE, kk2,
                            outline=(238, 226, 210), width=1, oa=kk2)
                    c.text(cx + 20, fy + 66, nm, 20, MUTED, "medium", "lm", kk2)
                cx += w + 14


# ---------------- 03 交付 ----------------
def s3_delivery(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(8)]
    vhead(c, "02 / 交付", ["说清楚，", "落到文件"], "拆任务、写文档、出表格、排大纲", t, b[0] - 0.2, 64)

    y = 520
    screen(c, t, y, 1400, 36, 1.0)
    nav_bar(c, y, "工作区", "竞品调研 · 12 个文件", 1.0)

    # 任务清单（前期）
    tk_off = seg(t, b[2] - 0.6, b[2] - 0.1)
    if tk_off < 1:
        for i, label in enumerate(["读取三份竞品资料", "提取要点", "生成对比表", "写方案正文", "排汇报大纲"]):
            k = spring(seg(t, b[0] - 0.1 + i * 0.25, b[0] + 0.3 + i * 0.25)) * (1 - tk_off)
            if k <= 0:
                continue
            yy = y + 190 + i * 92
            c.rrect(88, yy, W - 88, yy + 76, 16, WHITE, k, outline=(238, 228, 214), width=1, oa=k)
            done = t > b[2] - 1.2 - (5 - i) * 0.2
            if done:
                c.circle(122, yy + 38, 12, GREEN, k)
                ui.icon(c, "check", 114, yy + 30, 16, WHITE, k, 2.4)
            else:
                c.arc(110, yy + 26, 134, yy + 50, -90, 40, ACCENT, 2.2, k)
            c.text(154, yy + 38, label, 24, INK if done else MUTED, "regular", "lm", k)

    # 文件列表逐条出现
    files = [("方案.md", "doc"), ("对比表.csv", "table"), ("汇报大纲.md", "slides")]
    for i, (name, kind) in enumerate(files):
        k = spring(seg(t, b[2 + i] - 0.2, b[2 + i] + 0.5)) * (1 - seg(t, b[7] - 0.5, b[7] - 0.2))
        if k <= 0:
            continue
        yy = y + 180 + i * 150
        c.panel((88, yy, W - 88, yy + 124), 18, WHITE, 2, k, outline=(238, 226, 210))
        ui.icon(c, kind, 116, yy + 40, 34, ACCENT, k)
        c.text(170, yy + 34, name, 28, INK, "medium", "lt", k)
        c.text(170, yy + 74, "已生成 · 可打开、可下载", 19, FAINT, "regular", "lt", k * 0.9)
        c.rrect(W - 196, yy + 44, W - 120, yy + 84, 20, ACCENT, 0.12 * k)
        c.text(W - 158, yy + 64, "打开", 18, ACCENT, "medium", "mm", k)

    # 文档 / 表格：同一时刻只显示一个
    stage = "file"
    if t >= b[3] - 0.2:
        stage = "doc"
    if t >= b[4] - 0.2:
        stage = "table"
    if t >= b[7] - 0.5:
        stage = "final"

    if stage == "doc":
        yy = y + 660
        c.panel((88, yy, W - 88, yy + 560), 20, (255, 255, 255), 2, 1.0, outline=(238, 226, 210))
        c.text(124, yy + 34, "竞品对比方案", 30, INK, "bold", "lt", 1.0)
        c.rect(124, yy + 82, 124 + 60, yy + 86, ACCENT, 1.0)
        body = ["过去两个季度，头部三家份额从 41%", "降到 37%，中端价格带成为主要增", "量来源。", "",
                "关键差异：", "· 价格带低 23%，渠道少 3 个", "· 上新快一倍，复购率高 5pt"]
        n = int(len(body) * seg(t, b[3] + 0.2, b[4]))
        for i, ln in enumerate(body[:n]):
            c.text(124, yy + 118 + i * 44, ln, 22, (78, 70, 62), "regular", "lt", 1.0)

    if stage == "table":
        yy = y + 660
        c.panel((88, yy, W - 88, yy + 520), 20, WHITE, 2, 1.0, outline=(238, 226, 210))
        c.text(124, yy + 30, "对比表.csv", 30, INK, "bold", "lt", 1.0)
        rows = [("维度", "我们", "竞品 A"), ("价格带", "¥199", "¥259"), ("渠道", "6 个", "9 个"),
                ("上新", "双周", "月度"), ("复购", "31%", "26%")]
        for r, row in enumerate(rows):
            if t < b[4] + 0.2 + r * 0.3:
                continue
            yy2 = yy + 96 + r * 66
            for i, cell in enumerate(row):
                c.text(124 + i * 260, yy2, cell, 22, INK if r == 0 else MUTED,
                       "medium" if r == 0 else "regular", "lt", 1.0)
            if r:
                c.line([(124, yy2 + 40), (W - 124, yy2 + 40)], (238, 228, 214), 1, 0.7)

    if stage == "final":
        k = eo(seg(t, b[7] - 0.5, b[7] + 0.1))
        c.rrect(0, 0, W, H, 0, (247, 242, 234), 1.0 * k)
        c.text(72, 620, "三份文件，", 62, INK, "bold", "lt", k)
        c.text(72, 700, "都在工作区里。", 62, INK, "bold", "lt", k)
        for i, (nm, kd) in enumerate(files):
            kk = k * eo(seg(t, b[7] - 0.3 + i * 0.15, b[7] + 0.2 + i * 0.15))
            if kk <= 0:
                continue
            files_card(c, 72 + i * 312, 840, 288, 150, nm, kd, kk)


# ---------------- 04 专家 ----------------
def s4_experts(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(6)]
    vhead(c, "03 / 角色", ["不同的活", "不同的专家"], "各自的工作目录，互不打扰", t, b[0] - 0.2, 64)
    data = [("spark", "AI 助手", "写文档 · 查资料 · 跑任务", "workspaces/ws-2026"),
            ("clock", "任务管理", "排优先级 · 定时任务 · 记录", "tasks/"),
            ("grid", "配置管理", "专家 · 技能 · 插件", ".config/opencode/")]
    for i, (ic, name, desc, path) in enumerate(data):
        k = spring(seg(t, b[0] + i * 0.2, b[0] + 0.6 + i * 0.2))
        if k <= 0:
            continue
        focus = t > b[1] + i * 0.8
        y = 600 + i * 320
        c.panel((72, y, W - 72, y + 280), 26, WHITE, 3 if focus else 2, k, outline=ACCENT if focus else (238, 226, 210))
        c.circle(140, y + 80, 42, ACCENT, 0.12 * k)
        ui.icon(c, ic, 116, y + 56, 46, ACCENT, k)
        c.text(206, y + 52, name, 40, INK, "bold", "lt", k)
        c.text(206, y + 106, desc, 22, MUTED, "regular", "lt", k)
        c.line([(108, y + 180), (W - 108, y + 180)], LINE, 1, k * 0.7)
        c.text(108, y + 206, path, 19, FAINT, "mono", "lt", k)

    if t > b[3]:
        k = seg(t, b[3], b[3] + 0.6)
        c.text(72, 1530, "技能按需加载", 24, FAINT, "medium", "lt", k, spacing=2)
        for i, (ic, nm) in enumerate((("mic", "语音播报"), ("video", "抖音抓取"), ("doc", "报告模板"))):
            kk = k * eo(seg(t, b[3] + 0.2 + i * 0.15, b[3] + 0.6 + i * 0.15))
            if kk <= 0:
                continue
            x = 72 + i * 320
            c.panel((x, 1570, x + 296, 1650), 18, WHITE, 2, kk, outline=(238, 226, 210))
            ui.icon(c, ic, x + 26, 1596, 28, ACCENT, kk)
            c.text(x + 70, 1610, nm, 24, INK, "medium", "lm", kk)


# ---------------- 05 连接 ----------------
def s5_connect(img, t, sc):
    s5_connect.dark = True
    c = C(img, viz.Cam(1.0))
    bg(c, dark=True)
    b = [beat(sc, i) for i in range(5)]
    vhead(c, "04 / 连接", ["把手边的工具", "接进同一条链路"], "数据库、内部系统、第三方服务", t, b[0] - 0.2, 58, dark=True)

    y0 = 640
    items = [("db", "数据库"), ("branch", "内部系统"), ("plug", "第三方服务"), ("terminal", "终端执行")]
    for i, (ic, nm) in enumerate(items):
        k = spring(seg(t, b[1] + i * 0.15, b[1] + 0.5 + i * 0.15))
        if k <= 0:
            continue
        y = y0 + i * 120
        c.rrect(72, y, W - 72, y + 96, 20, (30, 24, 20), k, outline=(80, 56, 38), width=1, oa=k)
        c.circle(126, y + 48, 30, ACCENT, 0.16 * k)
        ui.icon(c, ic, 110, y + 32, 32, ACCENT, k)
        c.text(184, y + 48, nm, 28, (238, 226, 212), "medium", "lm", k)
        # 连线粒子
        px = 72 + ((t * 260 + i * 40) % 900)
        c.circle(px, y + 48, 4, ACCENT, 0.8 * k)

    if t > b[2]:
        k = spring(seg(t, b[2] + 0.1, b[2] + 0.6))
        ty = 1180
        c.panel((72, ty, W - 72, ty + 520), 22, (24, 19, 15), 3, k)
        lines = [("cmd", "bun run task:report --week 48"), ("", "读取 tasks/week-48.json …"),
                 ("err", "TypeError: rows.map …"), ("", "定位 report.ts:42，已修复"),
                 ("cmd", "bun run task:report --week 48"), ("ok", "已生成 report.md · 24 页")]
        yy = ty + 40
        n = int(len(lines) * seg(t, b[2] + 0.3, b[3] + 1.4))
        for i, (kind, val) in enumerate(lines[:n]):
            col = {"cmd": (238, 232, 224), "ok": (150, 200, 165), "err": (232, 140, 124)}.get(kind, (150, 140, 132))
            c.text(104, yy, val, 18, col, "mono", "lt", k)
            yy += 40

    if t > b[4]:
        k = seg(t, b[4], b[4] + 0.6)
        c.text(72, 1740, "一次对话，背后是一整条执行链路", 26, (206, 188, 168), "regular", "lt", k)


# ---------------- 06 定时 ----------------
def s6_schedule(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(5)]
    vhead(c, "05 / 到点", ["到点，", "它自己会做"], "任务自动跑，记录一条条留着", t, b[0] - 0.2, 64)

    # 大时钟
    k = spring(seg(t, b[0], b[0] + 0.6))
    cx, cy, r = W / 2, 800, 150
    c.circle(cx, cy, r, WHITE, k, )
    c.rrect(cx - r, cy - r, cx + r, cy + r, r, None, 0, outline=(236, 224, 210), width=2, oa=k)
    for i in range(12):
        ang = math.pi / 6 * i
        c.line([(cx + math.cos(ang) * (r - 22), cy + math.sin(ang) * (r - 22)),
                (cx + math.cos(ang) * (r - 10), cy + math.sin(ang) * (r - 10))], (206, 192, 176), 2, k)
    p = eio(seg(t, b[0] + 0.3, b[0] + 1.6))
    c.line([(cx, cy), (cx + math.cos(-math.pi / 2 + math.pi * 2 * (9 / 12) * p) * r * 0.42,
                       cy + math.sin(-math.pi / 2 + math.pi * 2 * (9 / 12) * p) * r * 0.42)], INK, 6, k)
    c.line([(cx, cy), (cx, cy - r * 0.7)], INK, 3.4, k)
    c.circle(cx, cy, 8, ACCENT, k)
    c.text(cx, cy + r + 24, "09:00", 34, INK, "mono", "mt", k)

    # 任务行
    rows = [("每日 数据巡检", "每天 09:00", "成功"), ("周五 周报生成", "每周五 17:30", "成功"),
            ("竞品页监控", "每 2 小时", "成功")]
    for i, (nm, cron, st) in enumerate(rows):
        kk = spring(seg(t, b[1] + i * 0.2, b[1] + 0.55 + i * 0.2))
        if kk <= 0:
            continue
        y = 1080 + i * 130
        c.panel((72, y, W - 72, y + 112), 20, WHITE, 2, kk, outline=(238, 226, 210))
        c.text(104, y + 26, nm, 26, INK, "medium", "lt", kk)
        c.text(104, y + 66, cron, 20, FAINT, "regular", "lt", kk)
        c.rrect(W - 216, y + 34, W - 104, y + 78, 22, GREEN, 0.12 * kk)
        c.text(W - 160, y + 56, st, 20, GREEN, "medium", "mm", kk)

    if t > b[2]:
        kk = spring(seg(t, b[2], b[2] + 0.5))
        c.panel((72, 1480, W - 72, 1660), 20, (32, 26, 21), 3, kk)
        c.circle(126, 1530, 26, ACCENT, kk)
        ui.icon(c, "mic", 110, 1514, 30, WHITE, kk, 2)
        c.text(176, 1514, "语音播报", 24, (236, 222, 206), "medium", "lt", kk)
        c.text(176, 1550, "本地合成 · 不上传", 18, (150, 134, 120), "regular", "lt", kk)
        for i in range(26):
            ph = i * 0.5
            v = abs(math.sin(t * 6 + ph) * 0.6 + math.sin(t * 10 + ph) * 0.4)
            bh = max(6, 60 * (0.2 + v * 0.8))
            bx = 120 + i * 32
            c.rrect(bx, 1610 - bh / 2, bx + 12, 1610 + bh / 2, 6, ACCENT, kk * 0.9)


# ---------------- 07 素材 ----------------
def s7_assets(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(5)]
    vhead(c, "06 / 全格式", ["什么都能接", "什么都能出"], "文档、表格、演示、音视频", t, b[0] - 0.2, 64)
    kinds = [("doc", "合同.docx"), ("table", "数据.xlsx"), ("slides", "汇报.pptx"),
             ("image", "封面.png"), ("video", "短片.mp4"), ("link", "抖音链接")]
    for i, (ic, nm) in enumerate(kinds):
        k = spring(seg(t, b[0] + 0.2 + i * 0.12, b[0] + 0.55 + i * 0.12))
        if k <= 0:
            continue
        x = 72 + (i % 2) * 476
        y = 620 + (i // 2) * 300
        c.panel((x, y, x + 452, y + 260), 22, WHITE, 2, k, outline=(238, 226, 210))
        c.circle(x + 60, y + 60, 34, ACCENT, 0.1 * k)
        ui.icon(c, ic, x + 42, y + 42, 36, ACCENT, k)
        c.text(x + 32, y + 120, nm, 26, INK, "medium", "lt", k)
        c.text(x + 32, y + 160, "直接打开 · 可编辑", 19, FAINT, "regular", "lt", k * 0.9)
        c.line([(x + 32, y + 200), (x + 300, y + 200)], LINE, 1, k * 0.6)

    if t > b[2]:
        k = spring(seg(t, b[2], b[2] + 0.5))
        c.panel((72, 1450, W - 72, 1650), 22, (32, 26, 21), 3, k)
        c.text(104, 1474, "抖音链接 → 三件产物", 26, (240, 228, 214), "medium", "lt", k)
        for i, nm in enumerate(["口播脚本", "视频封面", "素材归档"]):
            kk = k * eo(seg(t, b[2] + 0.35 + i * 0.2, b[2] + 0.7 + i * 0.2))
            if kk <= 0:
                continue
            x = 104 + i * 300
            c.rrect(x, 1530, x + 276, 1598, 16, (255, 244, 230), kk)
            c.text(x + 138, 1564, nm, 22, (150, 92, 40), "medium", "mm", kk)

    if t > b[3]:
        k = seg(t, b[3], b[3] + 0.5)
        c.text(72, 1690, "产物留在项目目录，不上云", 24, FAINT, "regular", "lt", k)


# ---------------- 08 一天 ----------------
def s9_case(img, t, sc):
    c = C(img, viz.Cam(1.0))
    bg(c)
    b = [beat(sc, i) for i in range(len(sc["lines"]))]
    vhead(c, "07 / 一天", ["从九点", "到五点"], "调研、周报、素材、复盘", t, b[0] - 0.4, 64)
    data = [("09:30", "方案.md", "竞品调研 · 12 页"), ("11:00", "周报.pdf", "图表一页对齐"),
            ("14:00", "抖音拆解", "脚本 / 封面 / 素材"), ("17:00", "复盘数据", "本周 12 次运行")]
    for i, (tm, nm, desc) in enumerate(data):
        k = spring(seg(t, b[i + 1] - 0.1, b[i + 1] + 0.45))
        if k <= 0:
            continue
        y = 620 + i * 280
        active = t >= b[i + 1] - 0.1 and (i == 3 or t < b[i + 2] - 0.1)
        c.panel((72, y, W - 72, y + 240), 24, WHITE, 3 if active else 2, k,
                outline=ACCENT if active else (238, 226, 210))
        c.text(104, y + 34, tm, 26, ACCENT, "medium", "lt", k)
        c.text(104, y + 76, nm, 40, INK, "bold", "lt", k)
        c.text(104, y + 140, desc, 22, MUTED, "regular", "lt", k)
        if active:
            c.rrect(W - 200, y + 90, W - 104, y + 134, 20, GREEN, 0.12 * k)
            c.text(W - 152, y + 112, "完成", 20, GREEN, "medium", "mm", k)


# ---------------- 09 收尾 ----------------
def s8_outro(img, t, sc):
    s8_outro.dark = True
    c = C(img, viz.Cam(1.0))
    b = [beat(sc, i) for i in range(4)]
    dur = sc["dur"]

    # 前段：品牌落版
    la = 1 - seg(t, b[2] - 0.4, b[2] + 0.1)
    if la > 0.01:
        bg(c, dark=True)
        k = spring(seg(t, 0.3, 1.1))
        c.glow(W / 2, 820, 320, (120, 62, 22), 60)
        c.rrect(W / 2 - 60, 700, W / 2 + 60, 820, 26, ACCENT, k * la)
        c.circle(W / 2 - 30, 736, 12, ACCENT_HI, k * la)
        c.text(W / 2, 880, "橙子 AI", 96, (250, 242, 232), "serif", "mt", k * la, spacing=6)
        c.line([(W / 2 - 70, 1010), (W / 2 - 70 + 140 * k, 1010)], ACCENT, 3, k * la)
        c.text(W / 2, 1060, "把今天的事交给它", 42, (232, 216, 200), "light", "mt", seg(t, b[1] - 0.1, b[1] + 0.8) * la, spacing=3)

    # 尾段：点赞关注卡
    if t > b[2] - 0.4:
        ka = eo(seg(t, b[2] - 0.4, b[2] + 0.3))
        c.rrect(0, 0, W, H, 0, (250, 246, 238), ka)
        # 细网格
        for gx in range(0, W, 90):
            c.line([(gx, 0), (gx, H)], (238, 230, 218), 1, 0.55 * ka)
        for gy in range(0, H, 90):
            c.line([(0, gy), (W, gy)], (238, 230, 218), 1, 0.55 * ka)
        c.text(W / 2, 420, "点赞", 168, (232, 158, 106), "serif", "mt", ka, spacing=18)
        c.text(W / 2, 660, "关注", 168, (232, 158, 106), "serif", "mt", ka, spacing=18)
        # 头像
        c.circle(W / 2, 1120, 128, WHITE, ka)
        c.circle(W / 2, 1120, 122, (250, 240, 226), ka)
        c.circle(W / 2, 1120, 46, ACCENT, ka)
        c.circle(W / 2 - 16, 1104, 16, ACCENT_HI, ka)
        c.text(W / 2, 1300, "橙子 AI", 46, INK, "serif", "mt", ka, spacing=6)
        c.text(W / 2, 1370, "你的 AI 工作搭子", 24, MUTED, "regular", "mt", ka, spacing=2)
        c.text(W / 2, 1620, "感谢支持，下期再见", 44, (150, 140, 130), "serif", "mt", ka, spacing=0)
