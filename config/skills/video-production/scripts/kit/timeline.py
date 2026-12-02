"""时间轴：把逐句配音时长编排成镜头与字幕。"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)

LEAD = 0.55          # 每场开头留白
LINE_GAP = 0.30      # 句间停顿
TAIL = 0.95          # 场尾留白


def load():
    with open(os.path.join(WS, "script.json"), "r", encoding="utf-8") as f:
        script = json.load(f)
    with open(os.path.join(WS, ".tmp", "tts", "durations.json"), "r", encoding="utf-8") as f:
        durs = json.load(f)

    by_scene = {}
    for r in durs:
        by_scene.setdefault(r["scene"], []).append(r)
    for k in by_scene:
        by_scene[k].sort(key=lambda r: r["index"])

    t = 0.0
    out = []
    for sc in script["scenes"]:
        lines = []
        cursor = t + LEAD
        for r in by_scene.get(sc["id"], []):
            lines.append({"text": r["text"], "start": cursor, "rel": cursor - t,
                          "dur": r["dur"], "file": r["file"]})
            cursor += r["dur"] + LINE_GAP
        dur = (cursor - t) + TAIL
        out.append({
            "id": sc["id"],
            "visual": sc["visual"],
            "start": t,
            "dur": dur,
            "lines": lines,
            "speech_end": cursor,
        })
        t += dur
    return script, out, t


def subtitles(scenes):
    """每句一条字幕，超长句按标点拆成两条，时间按字数比例分配。"""
    cues = []
    for sc in scenes:
        for ln in sc["lines"]:
            txt = ln["text"].strip()
            if len(txt) <= 26:
                cues.append({"start": ln["start"], "end": ln["start"] + ln["dur"], "text": txt})
                continue
            parts, cur = [], ""
            for ch in txt:
                cur += ch
                if ch in "，。；：、？！" and len(cur) >= 12:
                    parts.append(cur)
                    cur = ""
            if cur:
                parts.append(cur)
            total = sum(len(p) for p in parts)
            tt = ln["start"]
            for p in parts:
                d = ln["dur"] * len(p) / total
                cues.append({"start": tt, "end": tt + d, "text": p.strip("，。；：、")})
                tt += d
    return cues
