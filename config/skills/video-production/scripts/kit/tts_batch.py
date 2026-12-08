#!/usr/bin/env python3
"""逐短句配音：CosyVoice2 本地合成 + 去静音 + 速率归一 + 越界回退。

用法：python3 tts_batch.py --project <dir> [--target-rate 4.9] [--force]
输出：vo/<beat>.wav、vo/durations.json、vo/manifest.json
"""
from __future__ import annotations

import argparse
import json
import os
import re
import struct
import subprocess
import sys
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parents[2]          # skills/video-production
CFG_ROOT = SKILL_ROOT.parents[1]                           # config/
VOICE_ENV = CFG_ROOT / "skills" / "voice" / "scripts" / "env.sh"

BASE_INSTRUCT = (
    "You are a helpful assistant. 用自然、清晰、有节奏感的语气说这句话，"
    "吐字清楚，句尾干脆收住，不要拖腔。<|endofprompt|>"
)
NEUTRAL_INSTRUCT = "You are a helpful assistant.<|endofprompt|>"
MIN_RATE, MAX_RATE = 3.0, 7.5


def clean_len(text: str) -> float:
    n = 0.0
    for ch in text:
        if ch.isascii():
            if ch.isalnum():
                n += 0.45
        elif ch not in "，。、：；？！ ·":
            n += 1.0
    return n


def ensure_env() -> dict:
    out = subprocess.run(["bash", "-c", f'source "{VOICE_ENV}" && env'], capture_output=True, text=True)
    if out.returncode != 0:
        raise SystemExit("找不到语音技能的 env.sh，检查 config/skills/voice")
    env = dict(os.environ)
    for line in out.stdout.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            env[k] = v
    return env


def bounds(path: str, sr: int = 16000):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                         capture_output=True).stdout
    s = struct.unpack("<%dh" % (len(raw) // 2), raw)
    win = sr // 20
    env = [max((abs(x) for x in s[i:i + win]), default=0) for i in range(0, len(s), win)]
    if not env:
        return 0.0, 0.0
    th = (max(env) or 1) * 0.06
    idx = [i for i, v in enumerate(env) if v > th]
    if not idx:
        return 0.0, len(s) / sr
    return idx[0] * 0.05, min((idx[-1] + 1) * 0.05, len(s) / sr)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--target-rate", type=float, default=None,
                    help="目标语速（字/秒）；不填则从 style-spec.json 的 delivery.speech_rate 读，仍无则报错")
    ap.add_argument("--speed", type=float, default=1.06)
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    project = Path(a.project).resolve()
    script = json.loads((project / "script.json").read_text(encoding="utf-8"))
    beats = script.get("beats") or {}
    if not beats:
        raise SystemExit("script.json 缺少 beats（id → 文本）")

    env = ensure_env()
    sys.path.insert(0, os.path.join(env["TTS_HOME"], "CosyVoice"))
    import torch
    import torchaudio
    from cosyvoice.cli.cosyvoice import AutoModel

    model = AutoModel(model_dir=env["TTS_MODEL_FULL"])
    prompt = os.path.join(env["TTS_REPO"], "asset", "zero_shot_prompt.wav")
    vo = project / "vo"
    vo.mkdir(parents=True, exist_ok=True)

    durations, manifest = {}, []
    for bid, text in beats.items():
        final = vo / f"{bid}.wav"
        if final.exists() and not a.force:
            info = torchaudio.info(str(final))
            durations[bid] = round(info.num_frames / info.sample_rate, 3)
            manifest.append({"id": bid, "text": text, "duration": durations[bid], "cached": True})
            print(f"{bid}\tcached\t{durations[bid]:.2f}s", flush=True)
            continue

        nchar = clean_len(text)
        want = nchar / a.target_rate
        best = None
        for attempt in range(3):
            instruct = BASE_INSTRUCT if attempt < 2 else NEUTRAL_INSTRUCT
            chunks = [j["tts_speech"] for j in model.inference_instruct2(text, instruct, prompt, stream=False, speed=a.speed)]
            torchaudio.save(str(vo / "_raw.wav"), torch.cat(chunks, dim=1), model.sample_rate)
            lo, hi = bounds(str(vo / "_raw.wav"))
            score = abs((hi - lo) - want)
            if best is None or score < best[0]:
                best = (score, lo, hi, instruct)
            if score <= want * 0.12:
                break

        _, lo, hi, instruct = best
        cut = vo / "_cut.wav"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(vo / "_raw.wav"),
                        "-af", f"atrim=start={max(lo-0.03,0):.3f}:end={hi+0.12:.3f},asetpts=N/SR/TB",
                        "-ac", "1", "-ar", "24000", str(cut)], check=True)
        tempo = max(0.85, min(1.2, (hi - lo + 0.09) / want))
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(cut),
                        "-af", f"atempo={tempo:.3f},apad=pad_dur=0.02", "-ac", "1", "-ar", "24000", str(final)], check=True)

        info = torchaudio.info(str(final))
        dur = round(info.num_frames / info.sample_rate, 3)
        rate = round(nchar / dur, 2)
        flag = "" if MIN_RATE <= rate <= MAX_RATE else "  ⚠ 速率越界"
        durations[bid] = dur
        manifest.append({"id": bid, "text": text, "duration": dur, "rate": rate, "tempo": round(tempo, 2),
                         "instruct": "neutral" if instruct == NEUTRAL_INSTRUCT else "base"})
        print(f"{bid}\t{dur:.2f}s\t{rate:.2f} 字/秒{flag}", flush=True)

    for f in ("_raw.wav", "_cut.wav"):
        p = vo / f
        if p.exists():
            p.unlink()
    (vo / "durations.json").write_text(json.dumps(durations, ensure_ascii=False, indent=2), encoding="utf-8")
    (vo / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    bad = [m["id"] for m in manifest if m.get("rate") and not (MIN_RATE <= m["rate"] <= MAX_RATE)]
    print(json.dumps({"beats": len(durations), "total": round(sum(durations.values()), 2), "out_of_range": bad}, ensure_ascii=False))
    return 0 if not bad else 3


if __name__ == "__main__":
    sys.exit(main())
