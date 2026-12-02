"""批量合成口播：一次加载模型，逐句合成，输出 wav + durations.json。"""
import json
import os
import sys

ROOT = os.environ.get("TTS_HOME") or os.path.expanduser("~/Library/Application Support/橙子AI/tts")
sys.path.insert(0, os.path.join(ROOT, "CosyVoice"))
os.environ.setdefault("HF_HOME", os.path.join(ROOT, "hf"))
os.environ.setdefault("MODELSCOPE_CACHE", os.path.join(ROOT, "ms"))
os.environ.setdefault("OMP_NUM_THREADS", "10")

import numpy as np
import torch
import torchaudio
from cosyvoice.cli.cosyvoice import AutoModel

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
OUT = os.path.join(WS, ".tmp", "tts")
os.makedirs(OUT, exist_ok=True)

with open(os.path.join(WS, "script.json"), "r", encoding="utf-8") as f:
    script = json.load(f)

MODEL_DIR = os.path.join(ROOT, "pretrained_models", "CosyVoice2-0.5B")
PROMPT = os.path.join(ROOT, "CosyVoice", "asset", script["voice"].get("prompt", "zero_shot_prompt.wav"))

print("[load] start", flush=True)
cosyvoice = AutoModel(model_dir=MODEL_DIR)
sr = cosyvoice.sample_rate
print("[load] done sr=%d" % sr, flush=True)


def trim_silence(wav, sr, thresh=0.008, pad=0.06):
    mono = wav.abs().max(dim=0).values
    idx = (mono > thresh).nonzero(as_tuple=False)
    if idx.numel() == 0:
        return wav
    start = int(idx[0].item())
    end = int(idx[-1].item())
    pad_n = int(pad * sr)
    start = max(0, start - pad_n)
    end = min(wav.shape[1], end + pad_n)
    return wav[:, start:end]


records = []
for scene in script["scenes"]:
    for i, text in enumerate(scene["lines"]):
        name = "%s_%02d" % (scene["id"], i)
        path = os.path.join(OUT, name + ".wav")
        if os.path.exists(path):
            wav, _ = torchaudio.load(path)
            dur = wav.shape[1] / sr
            print("[skip] %s %.2fs" % (name, dur), flush=True)
            records.append({"scene": scene["id"], "index": i, "text": text, "file": path, "dur": round(dur, 3)})
            continue
        def synth(instruct):
            return torch.cat([
                j["tts_speech"]
                for j in cosyvoice.inference_instruct2(
                    text, instruct, PROMPT, stream=False, speed=float(script["voice"]["speed"]),
                )
            ], dim=1)

        speech = synth(script["voice"]["instruct"])
        rate = len(text) / max(0.01, speech.shape[1] / sr)
        if rate < 3.0 or rate > 7.5:
            print("[retry] %s rate=%.2f c/s -> neutral" % (name, rate), flush=True)
            speech = synth("You are a helpful assistant.<|endofprompt|>")
        speech = trim_silence(speech, sr)
        peak = speech.abs().max().item()
        if peak > 0:
            speech = speech / peak * 0.89
        torchaudio.save(path, speech, sr)
        dur = speech.shape[1] / sr
        print("[tts] %s %.2fs | %s" % (name, dur, text), flush=True)
        records.append({"scene": scene["id"], "index": i, "text": text, "file": path, "dur": round(dur, 3)})

with open(os.path.join(OUT, "durations.json"), "w", encoding="utf-8") as f:
    json.dump(records, f, ensure_ascii=False, indent=2)
print("ALL DONE", flush=True)
