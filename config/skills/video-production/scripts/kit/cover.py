"""封面：竖屏 1080x1920 + 横屏 1920x1080。"""
import os, sys
from PIL import Image, ImageDraw, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
import viz, timeline, scenes_v as SV
from viz import (ACCENT, ACCENT_HI, INK, MUTED, FAINT, WHITE, clamp, eo, seg)


def phone_png():
    """渲染一张竖屏界面作为封面主体。"""
    _, scenes, _ = timeline.load()
    sc = [s for s in scenes if s["id"] == "s2_reveal"][0]
    img = Image.new("RGBA", (1080, 1920), (247, 242, 234, 255))
    SV.s2_reveal(img, min(18.5, sc["dur"] - 0.5), sc)
    p = os.path.join(WS, ".tmp", "cover_phone.png")
    img.convert("RGB").save(p)
    return Image.open(p).convert("RGBA")


def base(w, h):
    img = Image.new("RGBA", (w, h), (250, 246, 239, 255))
    c = viz.Canvas(w, h, (250, 246, 239, 255)) if hasattr(viz, "Canvas") else None
    # 光晕
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(glow)
    d.ellipse([w * 0.35, -h * 0.15, w * 1.3, h * 0.55], fill=(255, 186, 120, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    img.alpha_composite(glow)
    # 网格
    d = ImageDraw.Draw(img)
    for gx in range(0, w, 72):
        d.line([(gx, 0), (gx, h)], fill=(240, 232, 220, 120), width=1)
    for gy in range(0, h, 72):
        d.line([(0, gy), (w, gy)], fill=(240, 232, 220, 120), width=1)
    return img


def draw_cover(w, h, portrait=True):
    img = base(w, h)
    d = ImageDraw.Draw(img)
    F = viz.F
    # logo
    d.ellipse([56, 56, 96, 96], fill=ACCENT)
    d.ellipse([66, 66, 82, 82], fill=ACCENT_HI)
    d.text((110, 60), "橙子 AI", font=F(34, "serif"), fill=INK)
    d.text((110, 102), "你的 AI 工作搭子", font=F(18, "regular"), fill=MUTED)

    if portrait:
        y = 300
        d.text((56, y), "17 个窗口", font=F(58, "serif"), fill=(168, 154, 140))
        # 删除线
        tw = F(58, "serif").getlength("17 个窗口")
        d.line([(56, y + 44), (56 + tw, y + 44)], fill=ACCENT, width=5)
        d.text((56, y + 96), "1 个搭子", font=F(112, "serif"), fill=INK)
        d.text((60, y + 250), "一句话，交出三份文件", font=F(40, "serif"), fill=(120, 88, 60))
        d.text((60, y + 316), "文档 · 数据 · 方案 · 代码 · 自动化", font=F(24, "regular"), fill=MUTED)
        # 角标
        d.rounded_rectangle([56, y + 386, 250, y + 440], 22, fill=ACCENT)
        d.text((84, y + 402), "3 分钟看懂", font=F(24, "medium"), fill=WHITE)
        # 手机
        ph = phone_png()
        crop = ph.crop((40, 520, 1040, 1920)).resize((760, 1064), Image.LANCZOS)
        crop = crop.rotate(-4, expand=True, resample=Image.BICUBIC)
        # 投影
        sh = Image.new("RGBA", crop.size, (0, 0, 0, 0))
        sh.paste((90, 55, 20, 110), (0, 0), crop.split()[3])
        sh = sh.filter(ImageFilter.GaussianBlur(28))
        px, py = 220, h - 1030
        img.alpha_composite(sh, (px + 14, py + 30))
        img.alpha_composite(crop, (px, py))
    else:
        y = 200
        d.text((90, y), "17 个窗口", font=F(64, "serif"), fill=(168, 154, 140))
        tw = F(64, "serif").getlength("17 个窗口")
        d.line([(90, y + 48), (90 + tw, y + 48)], fill=ACCENT, width=6)
        d.text((86, y + 108), "1 个搭子", font=F(150, "serif"), fill=INK)
        d.text((92, y + 300), "一句话，交出三份文件", font=F(48, "serif"), fill=(120, 88, 60))
        d.text((92, y + 380), "文档 · 数据 · 方案 · 代码 · 自动化", font=F(26, "regular"), fill=MUTED)
        d.rounded_rectangle([92, y + 450, 306, y + 510], 24, fill=ACCENT)
        d.text((122, y + 468), "3 分钟看懂", font=F(26, "medium"), fill=WHITE)
        ph = phone_png()
        crop = ph.crop((40, 520, 1040, 1920)).resize((620, 868), Image.LANCZOS)
        crop = crop.rotate(-5, expand=True, resample=Image.BICUBIC)
        sh = Image.new("RGBA", crop.size, (0, 0, 0, 0))
        sh.paste((90, 55, 20, 110), (0, 0), crop.split()[3])
        sh = sh.filter(ImageFilter.GaussianBlur(26))
        px, py = w - crop.width - 80, 120
        img.alpha_composite(sh, (px + 10, py + 24))
        img.alpha_composite(crop, (px, py))
    return img.convert("RGB")


if __name__ == "__main__":
    v = draw_cover(1080, 1920, True)
    v.save(os.path.join(WS, "封面_竖屏1080x1920.png"))
    l = draw_cover(1920, 1080, False)
    l.save(os.path.join(WS, "封面_横屏1920x1080.png"))
    print("cover ok")
