"""宣传海报 1080x1440。"""
import os, sys
from PIL import Image, ImageDraw, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
import viz
from viz import ACCENT, ACCENT_HI, INK, MUTED, FAINT, WHITE
from scenes_v import portrait_bg

W, H = 1080, 1440


def main():
    img = portrait_bg(False).crop((0, 0, W, H))
    d = ImageDraw.Draw(img)
    # 网格
    for gx in range(0, W, 72):
        d.line([(gx, 0), (gx, H)], fill=(240, 232, 220, 90), width=1)
    for gy in range(0, H, 72):
        d.line([(0, gy), (W, gy)], fill=(240, 232, 220, 90), width=1)
    F = viz.F
    d.ellipse([64, 64, 108, 108], fill=ACCENT)
    d.ellipse([75, 75, 92, 92], fill=ACCENT_HI)
    d.text((124, 70), "橙子 AI", font=F(36, "serif"), fill=INK)
    d.text((124, 116), "你的 AI 工作搭子", font=F(20, "regular"), fill=MUTED)

    d.text((64, 250), "把今天的事，", font=F(84, "serif"), fill=INK, spacing=2)
    d.text((64, 356), "交给它。", font=F(120, "serif"), fill=ACCENT, spacing=2)
    d.text((68, 520), "写文档 · 查资料 · 做表格 · 跑代码 · 出方案", font=F(26, "regular"), fill=MUTED)

    feats = [("01", "说清楚，就交付", "文档、对比表、汇报大纲，一次生成，落在工作区"),
             ("02", "专家与技能", "AI 助手 / 任务管理 / 配置管理，技能按需加载"),
             ("03", "到点自己跑", "定时任务自动执行，运行记录与语音播报")]
    y = 616
    for idx, title, desc in feats:
        d.text((64, y), idx, font=F(22, "medium"), fill=ACCENT)
        d.text((112, y - 8), title, font=F(38, "serif"), fill=INK)
        d.text((112, y + 48), desc, font=F(21, "regular"), fill=MUTED)
        d.line([(64, y + 90), (W - 64, y + 90)], fill=(232, 220, 204), width=1)
        y += 130

    # 底部：深色页脚
    d.rectangle([0, 1030, W, H], fill=(24, 19, 16))
    d.text((64, 1078), "一句话，交出三份文件", font=F(34, "serif"), fill=(245, 236, 224))
    for i, nm in enumerate(["方案.md", "对比表.csv", "汇报大纲.md"]):
        x = 64 + i * 300
        d.rounded_rectangle([x, 1150, x + 268, 1206], 16, outline=(90, 70, 54), width=1)
        d.text((x + 26, 1166), nm, font=F(24, "regular"), fill=(206, 188, 168))
    d.text((64, 1256), "橙子AI · 本地运行 · 数据不出设备", font=F(20, "regular"), fill=(140, 122, 106))
    img.convert("RGB").save(os.path.join(WS, "dist", "宣传海报_1080x1440.png"))
    print("poster ok")


if __name__ == "__main__":
    main()
