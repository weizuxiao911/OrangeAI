"""产品界面组件：窗口、侧栏、对话、工作台、文件树、表格、终端、任务中心。"""
import math

import viz
from viz import (ACCENT, ACCENT_HI, ACCENT_SOFT, BLUE, CARD, DARK, FAINT, GREEN, INK, LINE, MUTED,
                 RED, WHITE, clamp, eio, eo, lerp, seg, spring)


def icon(c, kind, x, y, s, color=INK, a=1.0, lw=1.8):
    u = s / 24.0

    def X(v):
        return x + v * u

    def Y(v):
        return y + v * u

    a = clamp(a)
    if a <= 0:
        return
    if kind == "doc":
        c.rrect(X(5), Y(3), X(19), Y(21), 2.5, None, 0, outline=color, width=lw, oa=a)
        for yy, xx in ((8, 15), (12, 15), (16, 11)):
            c.line([(X(8), Y(yy)), (X(xx), Y(yy))], color, lw * 0.85, a * 0.8)
    elif kind == "folder":
        c.rrect(X(3), Y(6), X(21), Y(19), 2.5, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(3), Y(9.4)), (X(9.6), Y(9.4))], color, lw, a)
    elif kind == "table":
        c.rrect(X(3), Y(5), X(21), Y(19), 2, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(3), Y(9.5)), (X(21), Y(9.5))], color, lw * 0.9, a)
        c.line([(X(3), Y(14.5)), (X(21), Y(14.5))], color, lw * 0.9, a)
        c.line([(X(9.5), Y(5)), (X(9.5), Y(19))], color, lw * 0.9, a)
    elif kind == "slides":
        c.rrect(X(3), Y(4), X(21), Y(17.5), 2, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(12), Y(17.5)), (X(12), Y(21))], color, lw, a)
        c.line([(X(8), Y(21)), (X(16), Y(21))], color, lw, a)
    elif kind == "image":
        c.rrect(X(3), Y(4), X(21), Y(20), 2, None, 0, outline=color, width=lw, oa=a)
        c.circle(X(8.5), Y(9), 1.7, color, a)
        c.line([(X(4.4), Y(17.2)), (X(10), Y(11)), (X(14), Y(15)), (X(17), Y(12)), (X(19.8), Y(16))], color, lw, a)
    elif kind == "audio":
        for i, hh in enumerate((5, 9, 13, 8, 4)):
            c.line([(X(4 + i * 4), Y(12 - hh / 2)), (X(4 + i * 4), Y(12 + hh / 2))], color, lw * 1.2, a)
    elif kind == "video":
        c.rrect(X(3), Y(6), X(21), Y(18), 2, None, 0, outline=color, width=lw, oa=a)
        c.text(X(10), Y(9), "", 6, color, a=a)
        c.line([(X(10), Y(9.5)), (X(15.5), Y(12)), (X(10), Y(14.5)), (X(10), Y(9.5))], color, lw, a)
    elif kind == "link":
        c.rrect(X(3), Y(9), X(12.2), Y(15), 3, None, 0, outline=color, width=lw, oa=a)
        c.rrect(X(11.8), Y(9), X(21), Y(15), 3, None, 0, outline=color, width=lw, oa=a)
    elif kind == "clock":
        c.rrect(X(3), Y(3), X(21), Y(21), 9, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(12), Y(7.5)), (X(12), Y(12.4)), (X(15.6), Y(14))], color, lw, a)
    elif kind == "calendar":
        c.rrect(X(3), Y(5), X(21), Y(20), 2, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(3), Y(9.5)), (X(21), Y(9.5))], color, lw, a)
        c.line([(X(7.5), Y(3)), (X(7.5), Y(6.6))], color, lw, a)
        c.line([(X(16.5), Y(3)), (X(16.5), Y(6.6))], color, lw, a)
        for i in range(3):
            c.line([(X(7.5 + i * 4.5), Y(14)), (X(9 + i * 4.5), Y(14))], color, lw, a * 0.9)
    elif kind == "terminal":
        c.rrect(X(2.5), Y(4), X(21.5), Y(20), 2.5, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(6), Y(9)), (X(9), Y(12)), (X(6), Y(15))], color, lw, a)
        c.line([(X(11), Y(15)), (X(16), Y(15))], color, lw, a)
    elif kind == "plug":
        c.line([(X(9), Y(3)), (X(9), Y(8))], color, lw, a)
        c.line([(X(15), Y(3)), (X(15), Y(8))], color, lw, a)
        c.rrect(X(6), Y(8), X(18), Y(14), 2, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(12), Y(14)), (X(12), Y(21))], color, lw, a)
    elif kind == "check":
        c.line([(X(4), Y(12.6)), (X(9.6), Y(18.2)), (X(20), Y(6))], color, lw * 1.1, a)
    elif kind == "spark":
        c.line([(X(12), Y(2.6)), (X(13.6), Y(10.4)), (X(21.4), Y(12)), (X(13.6), Y(13.6)), (X(12), Y(21.4)),
                (X(10.4), Y(13.6)), (X(2.6), Y(12)), (X(10.4), Y(10.4)), (X(12), Y(2.6))], color, lw * 0.8, a)
    elif kind == "user":
        c.rrect(X(8.4), Y(3.6), X(15.6), Y(13), 3.6, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(4.6), Y(21)), (X(4.6), Y(18.4)), (X(6.2), Y(16.2)), (X(9), Y(15.4)), (X(15), Y(15.4)),
                (X(17.8), Y(16.6)), (X(19.4), Y(19)), (X(19.4), Y(21))], color, lw, a)
    elif kind == "search":
        c.rrect(X(4), Y(4), X(17), Y(17), 6.5, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(15.6), Y(15.6)), (X(21), Y(21))], color, lw * 1.15, a)
    elif kind == "play":
        c.line([(X(8), Y(5)), (X(19), Y(12)), (X(8), Y(19)), (X(8), Y(5))], color, lw * 1.1, a)
    elif kind == "arrow":
        c.line([(X(4), Y(12)), (X(19), Y(12))], color, lw, a)
        c.line([(X(13), Y(6)), (X(19.6), Y(12)), (X(13), Y(18))], color, lw, a)
    elif kind == "send":
        c.line([(X(3.4), Y(12)), (X(21), Y(4)), (X(14), Y(21)), (X(11.6), Y(13.6)), (X(3.4), Y(12))], color, lw, a)
    elif kind == "db":
        c.rrect(X(4), Y(3.5), X(20), Y(9), 2.6, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(4), Y(9)), (X(4), Y(18.4))], color, lw, a)
        c.line([(X(20), Y(9)), (X(20), Y(18.4))], color, lw, a)
        c.line([(X(4), Y(13.6)), (X(20), Y(13.6))], color, lw * 0.8, a * 0.7)
        c.line([(X(4), Y(18.4)), (X(7), Y(20.2)), (X(12), Y(21)), (X(17), Y(20.2)), (X(20), Y(18.4))], color, lw, a)
    elif kind == "grid":
        for gx in (4, 13):
            for gy in (4, 13):
                c.rrect(X(gx), Y(gy), X(gx + 7), Y(gy + 7), 1.6, None, 0, outline=color, width=lw, oa=a)
    elif kind == "branch":
        c.circle(X(7), Y(6), 2.2, color, a)
        c.circle(X(7), Y(18), 2.2, color, a)
        c.circle(X(17), Y(12), 2.2, color, a)
        c.line([(X(7), Y(8.2)), (X(7), Y(15.8))], color, lw, a)
        c.line([(X(7), Y(12)), (X(14.8), Y(12))], color, lw, a)
    elif kind == "mic":
        c.rrect(X(9), Y(3), X(15), Y(14), 3, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(5), Y(11)), (X(5), Y(12)), (X(7.4), Y(16)), (X(12), Y(17.4)), (X(16.6), Y(16)), (X(19), Y(12)),
                (X(19), Y(11))], color, lw, a)
        c.line([(X(12), Y(17.4)), (X(12), Y(21))], color, lw, a)
    elif kind == "download":
        c.line([(X(12), Y(3)), (X(12), Y(15))], color, lw, a)
        c.line([(X(7), Y(10)), (X(12), Y(15.6)), (X(17), Y(10))], color, lw, a)
        c.line([(X(4), Y(20)), (X(20), Y(20))], color, lw, a)
    elif kind == "close":
        c.line([(X(6), Y(6)), (X(18), Y(18))], color, lw, a)
        c.line([(X(18), Y(6)), (X(6), Y(18))], color, lw, a)
    elif kind == "history":
        c.rrect(X(3), Y(4), X(19), Y(20), 2, None, 0, outline=color, width=lw, oa=a)
        c.line([(X(7), Y(9)), (X(15), Y(9))], color, lw, a)
        c.line([(X(7), Y(13)), (X(15), Y(13))], color, lw, a)


def app_window(c, x, y, w, h, a=1.0, radius=20, shadow=3):
    if a <= 0.01:
        return
    c.panel((x, y, x + w, y + h), radius, WHITE, shadow, a)
    c.rrect(x, y, x + w, y + 46, radius, (252, 247, 240), a, outline=LINE, width=1, oa=a * 0.8)
    c.rect(x, y + 30, x + w, y + 46, (252, 247, 240), a)
    for i, col in enumerate([(230, 204, 182), (234, 210, 190), (238, 216, 196)]):
        c.circle(x + 24 + i * 19, y + 23, 5.4, col, a)
    c.text(x + w / 2, y + 23, "橙子 AI", 14.5, MUTED, "medium", "mm", a)


def sidebar(c, x, y, w, h, a=1.0, active="新对话", reveal=1.0):
    c.rrect(x, y, x + w, y + h, 0, (252, 248, 242), a * 0.92)
    c.line([(x + w, y), (x + w, y + h)], LINE, 1, a * 0.6)
    lx, ly = x + 24, y + 40
    c.circle(lx + 12, ly, 12, ACCENT, a)
    c.circle(lx + 8, ly - 4, 4, ACCENT_HI, a)
    c.text(lx + 34, ly, "橙子 AI", 16.5, INK, "bold", "lm", a)
    items = [("spark", "新对话"), ("clock", "定时任务"), ("grid", "专家·技能"), ("plug", "插件·连接器")]
    iy = y + 96
    for i, (ic, label) in enumerate(items):
        k = eo(seg(reveal, 0.05 + i * 0.08, 0.35 + i * 0.08))
        if k <= 0:
            continue
        on = label == active
        if on:
            c.rrect(x + 10, iy - 15, x + w - 12, iy + 15, 9, (255, 238, 216), a * k)
            c.rect(x + 10, iy - 8, x + 12.4, iy + 8, ACCENT, a * k)
        icon(c, ic, x + 24, iy - 9, 18, ACCENT if on else MUTED, a * k * (0.85 if not on else 1))
        c.text(x + 52, iy, label, 14, ACCENT if on else MUTED, "medium" if on else "regular", "lm", a * k)
        iy += 44

    iy += 14
    c.text(x + 22, iy, "项目", 11, FAINT, "medium", "lm", a * 0.9, spacing=1.4)
    iy += 26
    c.rrect(x + 14, iy - 10, x + w - 14, iy + 34, 8, (255, 252, 246), a)
    icon(c, "folder", x + 24, iy - 4, 15, ACCENT, a * 0.75)
    c.text(x + 46, iy, "市场部 / 竞品调研", 12, MUTED, "regular", "lm", a)
    c.text(x + 46, iy + 18, "12 个文件", 10.5, FAINT, "regular", "lm", a * 0.9)
    iy += 56
    c.text(x + 22, iy, "最近", 11, FAINT, "medium", "lm", a * 0.9, spacing=1.4)
    iy += 24
    for i, t in enumerate(["竞品对比方案", "周报自动生成", "抖音素材归档"]):
        c.text(x + 24, iy, t, 12, MUTED, "regular", "lm", a * (0.95 - i * 0.16))
        iy += 27
    icon(c, "history", x + 24, y + h - 40, 15, FAINT, a * 0.6)
    c.text(x + 46, y + h - 33, "回收站", 11.5, FAINT, "regular", "lm", a * 0.6)


def chat_header(c, x, y, w, a=1.0, title="竞品资料 → 对比方案"):
    c.text(x + 24, y + 12, title, 15, INK, "medium", "lt", a)
    c.rrect(x + 24, y + 38, x + 24 + 70, y + 60, 11, (255, 240, 222), a * 0.9)
    c.text(x + 59, y + 49, "AI 助手", 10.5, (150, 88, 34), "medium", "mm", a)
    c.text(x + 102, y + 49, "DeepSeek V4", 10.5, FAINT, "regular", "lm", a * 0.9)
    icon(c, "history", x + w - 44, y + 16, 16, FAINT, a * 0.7)
    c.line([(x, y + 72), (x + w, y + 72)], LINE, 1, a * 0.55)


def user_bubble(c, x, y, w, s, a=1.0, size=14.5, max_w=330):
    lines = c.wrap(s, size, max_w)
    bw = max(c.tw(l, size) for l in lines) + 32
    bh = len(lines) * size * 1.6 + 22
    bx = x + w - bw - 8
    c.rrect(bx, y, x + w - 8, y + bh, 12, (222, 112, 26), 0.95 * a)
    for i, l in enumerate(lines):
        c.text(bx + 16, y + 11 + i * size * 1.6, l, size, (255, 250, 244), "regular", "lt", a)
    return y + bh + 16


def assistant_head(c, x, y, a=1.0, label="橙子"):
    c.circle(x + 12, y + 12, 12, ACCENT, a)
    c.circle(x + 8, y + 8, 3.8, ACCENT_HI, a)
    c.text(x + 30, y + 12, label, 12, MUTED, "medium", "lm", a)
    return y + 34


def composer(c, x, y, w, h, s="", typed=1.0, a=1.0, placeholder="说清楚要做什么，剩下的交给它", focus=0.0, caret=0.0):
    c.rrect(x, y, x + w, y + h, 14, WHITE, a, outline=ACCENT if focus > 0.5 else (228, 216, 202),
            width=1.5 if focus > 0.5 else 1.1, oa=a)
    if s:
        n = int(len(s) * clamp(typed))
        shown = s[:n]
        c.text(x + 18, y + 15, shown, 13, INK, "regular", "lt", a)
        if caret and n < len(s) and int(caret * 2) % 2 == 0:
            cw = c.tw(shown, 13)
            c.rect(x + 18 + cw + 1, y + 13, x + 19.4 + cw, y + 34, ACCENT, a * 0.9)
        c.line([(x + 18, y + h - 14), (x + 120, y + h - 14)], (238, 230, 218), 0, a)
    else:
        c.text(x + 18, y + 15, placeholder, 13, FAINT, "regular", "lt", a * 0.9)
    for i, ch in enumerate(("AI 助手", "DeepSeek V4")):
        cw = c.tw(ch, 10) + 18
        bx = x + 16 + i * (cw + 8)
        c.rrect(bx, y + h - 26, bx + cw, y + h - 10, 8, (250, 244, 235), a * 0.9)
        c.text(bx + cw / 2, y + h - 18, ch, 10, MUTED, "medium", "mm", a * 0.9)
    cx, cy = x + w - 34, y + h / 2
    c.circle(cx, cy, 14, ACCENT, a)
    c.line([(cx, cy + 5.5), (cx, cy - 5.5)], WHITE, 2.0, a)
    c.line([(cx - 4.6, cy - 0.6), (cx, cy - 5.8), (cx + 4.6, cy - 0.6)], WHITE, 2.0, a)


def file_row(c, x, y, name, kind="doc", a=1.0, size=12, meta="", active=False, hl=0.0):
    if hl > 0:
        c.rrect(x - 8, y - 10, x + 232, y + 10, 6, (255, 238, 216), a * hl)
    icon(c, kind, x, y - 8, 15, ACCENT if active or hl > 0 else MUTED, a * (0.85 + 0.15 * hl))
    c.text(x + 22, y, name, size, INK if active else MUTED, "medium" if active else "regular", "lm", a)
    if meta:
        c.text(x + 232, y, meta, 9.5, FAINT, "regular", "rm", a * 0.85)


def doc_preview(c, x, y, w, blocks, reveal, a=1.0, size=12.5):
    yy = y
    for i, (kind, val) in enumerate(blocks):
        k = clamp((reveal - i) * 2)
        if k <= 0:
            break
        if kind == "h1":
            c.text(x, yy, val, 21, INK, "bold", "lt", a * k)
            yy += 36
        elif kind == "h2":
            c.text(x, yy, val, 13.5, INK, "medium", "lt", a * k)
            yy += 26
        elif kind == "p":
            for line in c.wrap(val, size, w):
                c.text(x, yy, line, size, (76, 68, 60), "regular", "lt", a * k)
                yy += size * 1.7
            yy += 10
        elif kind == "bullet":
            c.circle(x + 3, yy + size * 0.62, 2.4, ACCENT, a * k)
            for line in c.wrap(val, size, w - 14):
                c.text(x + 14, yy, line, size, (76, 68, 60), "regular", "lt", a * k)
                yy += size * 1.7
            yy += 4
        elif kind == "rule":
            c.line([(x, yy), (x + w, yy)], LINE, 1, a * k * 0.9)
            yy += 16
    return yy


TABLE_ROWS = [
    ("价格带", "¥199/月", "¥259/月", "低 23%"),
    ("渠道覆盖", "6 个", "9 个", "少 3 个"),
    ("上新节奏", "双周", "月度", "快一倍"),
    ("复购率", "31%", "26%", "高 5pt"),
]


def table_view(c, x, y, w, reveal, a=1.0, t=0.0):
    cols = ["维度", "我们", "竞品 A", "差异"]
    cw = w / 4
    for i, name in enumerate(cols):
        c.text(x + i * cw, y, name, 11, FAINT, "medium", "lt", a * 0.9)
    c.line([(x, y + 24), (x + w, y + 24)], LINE, 1, a * 0.8)
    for r, row in enumerate(TABLE_ROWS):
        k = clamp((reveal - r) * 1.6)
        if k <= 0:
            continue
        yy = y + 38 + r * 46
        if r % 2 == 0:
            c.rrect(x - 8, yy - 8, x + w + 8, yy + 30, 6, (252, 247, 240), a * k * 0.9)
        for i, val in enumerate(row):
            c.text(x + i * cw, yy, val, 12, ACCENT if i == 3 else INK, "medium" if i == 3 else "regular", "lt", a * k)
        pulse = 0.5 + 0.5 * math.sin(t * 2.4 + r)
        c.rrect(x + 3 * cw - 6, yy - 7, x + w + 2, yy + 29, 6, None, 0, outline=ACCENT, width=1.1,
                oa=a * k * (0.18 + 0.22 * pulse))
    return y + 38 + len(TABLE_ROWS) * 46


def term_text(c, x, y, s, size, color, a=1.0):
    """终端文字：ASCII 用等宽，中文用思源，避免缺字。"""
    cx = x
    run = ""
    mode = None
    for ch in s:
        m = "mono" if ord(ch) < 128 else "cjk"
        if mode is None or m == mode:
            run += ch
            mode = m
        else:
            c.text(cx, y, run, size, color, "mono" if mode == "mono" else "regular", "lt", a)
            cx += c.tw(run, size, "mono" if mode == "mono" else "regular")
            run = ch
            mode = m
    if run:
        c.text(cx, y, run, size, color, "mono" if mode == "mono" else "regular", "lt", a)


def terminal(c, x, y, w, h, lines, reveal=1.0, a=1.0, title="zsh — 橙子 AI"):
    c.panel((x, y, x + w, y + h), 14, (24, 19, 15), 3, a)
    c.rrect(x, y, x + w, y + 34, 14, (36, 29, 23), a)
    c.rect(x, y + 18, x + w, y + 34, (36, 29, 23), a)
    for i, col in enumerate([(236, 108, 92), (232, 178, 74), (110, 190, 120)]):
        c.circle(x + 20 + i * 17, y + 17, 4.6, col, a * 0.9)
    c.text(x + w / 2, y + 17, title, 10.5, (150, 138, 126), "medium", "mm", a * 0.8)
    yy = y + 50
    for i, (kind, val) in enumerate(lines):
        k = clamp((reveal - i) * 2)
        if k <= 0:
            break
        if kind == "cmd":
            c.text(x + 18, yy, "❯", 11, ACCENT_HI, "mono", "lt", a * k)
            term_text(c, x + 38, yy, val, 11, (238, 232, 224), a * k)
        elif kind == "ok":
            c.text(x + 18, yy, "✓", 11, (110, 200, 145), "mono", "lt", a * k)
            term_text(c, x + 38, yy, val, 11, (160, 194, 168), a * k)
        elif kind == "err":
            c.text(x + 18, yy, "✕", 11, (230, 116, 96), "mono", "lt", a * k)
            term_text(c, x + 38, yy, val, 11, (228, 146, 132), a * k)
        else:
            term_text(c, x + 38, yy, val, 11, (146, 138, 130), a * k)
        yy += 23
        if yy > y + h - 24:
            break


def toast(c, x, y, w, title, body, a=1.0, accent=ACCENT, kind="check"):
    h = 62
    c.panel((x, y, x + w, y + h), 13, (255, 253, 249), 2, a, outline=(240, 228, 212))
    c.circle(x + 26, y + 24, 13, accent, a * 0.13)
    icon(c, kind, x + 19, y + 17, 14, accent, a)
    c.text(x + 46, y + 16, title, 11.5, INK, "medium", "lt", a)
    c.text(x + 46, y + 36, body, 10, MUTED, "regular", "lt", a * 0.9)


def waveform(c, x, y, w, h, t, a=1.0, color=ACCENT, bars=40, amp=1.0):
    for i in range(bars):
        ph = i * 0.44
        v = abs(math.sin(t * 6.0 + ph) * 0.62 + math.sin(t * 10.7 + ph * 1.7) * 0.38)
        v = (0.16 + v * 0.84) * amp
        bh = max(3, h * v)
        bx = x + i * (w / bars)
        c.rrect(bx, y + (h - bh) / 2, bx + (w / bars) * 0.5, y + (h + bh) / 2, 1.8, color, a * (0.5 + 0.5 * v))


def task_panel(c, x, y, w, h, a=1.0, prog=1.0, rows=None):
    c.panel((x, y, x + w, y + h), 16, WHITE, 2, a, outline=(238, 226, 210))
    c.text(x + 22, y + 16, "任务中心", 14.5, INK, "bold", "lt", a)
    c.text(x + w - 22, y + 18, "本周 12 次运行", 9.5, FAINT, "regular", "rt", a * 0.9)
    c.line([(x + 16, y + 46), (x + w - 16, y + 46)], LINE, 1, a * 0.7)
    rows = rows or [
        ("每日 数据巡检", "每天 09:00", "成功", GREEN),
        ("周五 周报生成", "每周五 17:30", "成功", GREEN),
        ("竞品页监控", "每 2 小时", "成功", GREEN),
        ("抖音素材归档", "每天 13:00", "重试", (198, 140, 52)),
    ]
    for i, (name, cron, state, col) in enumerate(rows):
        k = eo(seg(prog, i * 0.12, i * 0.12 + 0.26))
        if k <= 0:
            continue
        yy = y + 66 + i * 56
        c.circle(x + 30, yy + 12, 9, col, a * k * 0.15)
        icon(c, "clock", x + 23, yy + 5, 14, col, a * k)
        c.text(x + 48, yy + 2, name, 11.5, INK, "medium", "lt", a * k)
        c.text(x + 48, yy + 22, cron, 9.5, FAINT, "regular", "lt", a * k * 0.95)
        c.rrect(x + w - 66, yy + 2, x + w - 20, yy + 24, 11, col, 0.12 * a * k)
        c.text(x + w - 43, yy + 13, state, 9.5, col, "medium", "mm", a * k)
