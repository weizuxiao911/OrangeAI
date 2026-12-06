#!/usr/bin/env python3
"""唯一时间源：把逐句时长编排成镜头/字幕/音轨时间轴，并做一致性校验。

用法：
  python3 timeline.py build --project <dir> [--lead 0.9 --gap-beat .14 --gap-line .32 --gap-scene .8]
  python3 timeline.py check --project <dir>
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def load(project: Path):
    script = json.loads((project / "script.json").read_text(encoding="utf-8"))
    dur_path = project / "vo" / "durations.json"
    if not dur_path.exists():
        raise SystemExit(f"缺少 {dur_path}（先跑 tts_batch.py）")
    durations = json.loads(dur_path.read_text(encoding="utf-8"))
    return script, durations


def with_abs_lines(scenes: list) -> list:
    """给每个镜头补一份绝对时间的行（line_abs），供字幕/播放器/UI 直接使用。

    scenes[].lines[] 的 start/end 是镜头内相对时间；跨镜头消费时必须加 scene.start，
    否则所有镜头的第一句都会落在同一时刻。
    """
    out = []
    for scene in scenes:
        base = scene["start"]
        out.append(
            {
                **scene,
                "line_abs": [
                    {
                        **line,
                        "start": round(base + line["start"], 3),
                        "end": round(base + line["end"], 3),
                        "cues": [round(base + cue, 3) for cue in line.get("cues", [])],
                    }
                    for line in scene["lines"]
                ],
            }
        )
    return out


def build(args) -> int:
    project = Path(args.project).resolve()
    script, durations = load(project)
    beats_text = script.get("beats", {})

    t = args.lead
    abs_beats = []
    scenes = []
    for si, scene in enumerate(script["scenes"]):
        s_start = t
        lines = []
        for li, line in enumerate(scene["lines"]):
            if li:
                t += args.gap_line
            l_start = t
            cues = []
            for bi, bid in enumerate(line["beats"]):
                if bid not in durations:
                    raise SystemExit(f"durations.json 缺少 {bid}")
                if bi:
                    t += args.gap_beat
                cues.append(round(t, 3))
                abs_beats.append({"id": bid, "start": round(t, 3), "duration": round(durations[bid], 3)})
                t += durations[bid]
            lines.append({"id": line["id"], "text": line["text"], "beats": line["beats"],
                          "start": round(l_start, 3), "end": round(t, 3), "cues": cues})
        s_end = t + (args.gap_scene if si < len(script["scenes"]) - 1 else args.tail)
        off = s_start - args.pre
        scenes.append(
            {
                "id": scene["id"],
                "chip": scene.get("chip", scene["id"]),
                "layout": scene.get("layout", "default"),
                "start": round(s_start - args.pre, 3),
                "end": round(s_end, 3),
                "lines": [
                    {"id": l["id"], "text": l["text"], "beats": l["beats"], "start": round(l["start"] - off, 3),
                     "end": round(l["end"] - off, 3), "cues": [round(c - off, 3) for c in l["cues"]]}
                    for l in lines
                ],
            }
        )
        t = s_end

    timeline = {
        "version": 2,
        "total": round(t, 3),
        "canvas": script.get("canvas", {"width": 1080, "height": 1920}),
        "fps": script.get("fps", 30),
        "lead": args.lead,
        "gaps": {"beat": args.gap_beat, "line": args.gap_line, "scene": args.gap_scene},
        "scenes": with_abs_lines(scenes),
        "beats": abs_beats,
        # 字幕必须是绝对时间：scenes[].lines[] 里是镜头相对时间，直接拿来会让所有字幕挤在片头。
        "srt": [
            {
                "idx": i + 1,
                "start": round(s["start"] + l["start"], 3),
                "end": round(s["start"] + l["end"], 3),
                "text": l["text"],
            }
            for i, (s, l) in enumerate([(s, l) for s in scenes for l in s["lines"]])
        ],
        "beats_text": beats_text,
    }
    out = project / "build" / "timeline.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(timeline, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "total": timeline["total"], "scenes": len(scenes), "beats": len(abs_beats), "out": str(out)}, ensure_ascii=False))
    return check_project(project, timeline)


def check_project(project: Path, timeline=None) -> int:
    timeline = timeline or json.loads((project / "build" / "timeline.json").read_text(encoding="utf-8"))
    problems = []

    # G1: 每句绝对起点 == 镜头起点 + 相对 cue（镜头 start 已含 pre 提前量）
    used = set()
    for s in timeline["scenes"]:
        offset = s["start"]
        for l in s["lines"]:
            for cue in l["cues"]:
                target = round(offset + cue, 3)
                hit = [b for b in timeline["beats"] if abs(b["start"] - target) < 0.02 and b["id"] not in used]
                if not hit:
                    problems.append(f"G1 {l['id']} cue {cue} 找不到对应句子（期望 {target}）")
                else:
                    used.add(hit[0]["id"])

    # 镜头顺序：允许 pre 提前量造成的区间交叠，但不允许倒序或过度重叠
    pre = timeline.get("gaps", {}).get("pre", 0.45)
    for a, b in zip(timeline["scenes"], timeline["scenes"][1:]):
        if b["start"] < a["start"]:
            problems.append(f"镜头倒序：{a['id']} → {b['id']}")
        if a["end"] - b["start"] > 1.2:
            problems.append(f"镜头过度交叠：{a['id']}(end {a['end']}) 与 {b['id']}(start {b['start']})")

    # 句子覆盖
    missing = [b["id"] for b in timeline["beats"] if b["id"] not in used]
    if missing:
        problems.append(f"未被任何字幕窗口覆盖的句子：{missing[:6]}")

    if problems:
        print(json.dumps({"gate": "G1", "ok": False, "problems": problems}, ensure_ascii=False, indent=2))
        return 1
    print(json.dumps({"gate": "G1", "ok": True, "beats": len(timeline["beats"]), "total": timeline["total"]}, ensure_ascii=False))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--project", required=True)
    b.add_argument("--lead", type=float, default=0.9)
    b.add_argument("--pre", type=float, default=0.45, help="镜头提前量（画面先于第一句出现）")
    b.add_argument("--tail", type=float, default=1.4)
    b.add_argument("--gap-beat", type=float, default=0.14)
    b.add_argument("--gap-line", type=float, default=0.32)
    b.add_argument("--gap-scene", type=float, default=0.8)
    c = sub.add_parser("check")
    c.add_argument("--project", required=True)
    a = ap.parse_args()
    return build(a) if a.cmd == "build" else check_project(Path(a.project).resolve())


if __name__ == "__main__":
    sys.exit(main())
