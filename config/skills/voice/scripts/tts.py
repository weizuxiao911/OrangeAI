#!/usr/bin/env python3
"""本地中文 TTS：CosyVoice2-0.5B（full）/ CosyVoice-300M-Instruct（small）。

由 say.sh 调用，不要直接依赖其内部路径。成功时向 stdout 打印一行 JSON 摘要。
"""

import argparse
import json
import os
import resource
import sys
import time

# CosyVoice2 的语气指令：英文 system 前缀 + 中文描述 + <|endofprompt|>
TONES_FULL = {
    "neutral": "You are a helpful assistant.<|endofprompt|>",
    "gentle": "You are a helpful assistant. 用年轻女声，非常温柔、轻声细语的语气，放慢一点说这句话。<|endofprompt|>",
    "playful": "You are a helpful assistant. 用年轻女声，轻松俏皮、像朋友开玩笑一样的语气说这句话，不要夸张或奇怪的音调。<|endofprompt|>",
    "stern": "You are a helpful assistant. 用严厉、不容商量的语气，简短有力地命令对方。<|endofprompt|>",
    "scold": "You are a helpful assistant. 用有点凶、像在训人的语气，提高音量说。<|endofprompt|>",
    "boss": "You are a helpful assistant. 用强势、命令式、低沉有力的语气说这句话。<|endofprompt|>",
}

# CosyVoice-300M-Instruct 的语气指令：纯中文描述 + <|endofprompt|>
TONES_SMALL = {
    "neutral": "用自然的语气说这句话。<|endofprompt|>",
    "gentle": "用年轻女声，非常温柔、轻声细语的语气，放慢一点说这句话。<|endofprompt|>",
    "playful": "用年轻女声，轻松俏皮、像朋友开玩笑一样的语气说这句话，不要夸张或奇怪的音调。<|endofprompt|>",
    "stern": "用严厉、不容商量的语气，简短有力地命令对方。<|endofprompt|>",
    "scold": "用有点凶、像在训人的语气，提高音量说。<|endofprompt|>",
    "boss": "用强势、命令式、低沉有力的语气说这句话。<|endofprompt|>",
}

VOICES = {
    "default": "zero_shot_prompt.wav",
    "alt": "cross_lingual_prompt.wav",
}

PROFILES = {
    "full": {"dir": "CosyVoice2-0.5B", "api": "instruct2"},
    "small": {"dir": "CosyVoice-300M-Instruct", "api": "instruct"},
}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="本地中文 TTS")
    p.add_argument("text", nargs="?", help="要合成的话")
    p.add_argument("--text", dest="text_flag")
    p.add_argument("--profile", default=os.environ.get("TTS_PROFILE", "full"), choices=sorted(PROFILES))
    p.add_argument("--tone", default="neutral", choices=sorted(TONES_FULL))
    p.add_argument("--instruct", default=None, help="自定义语气指令，覆盖 --tone")
    p.add_argument("--voice", default="default", choices=sorted(VOICES))
    p.add_argument("--speaker", default="中文女", help="small 档位的音色（list_available_spks 可查）")
    p.add_argument("--speed", type=float, default=1.0)
    p.add_argument("--out", required=True)
    p.add_argument("--play", action="store_true")
    p.add_argument("--prompt", default=None, help="自定义参考音频路径（仅 full 档）")
    return p.parse_args()


def main() -> int:
    args = parse_args()
    text = (args.text or args.text_flag or "").strip()
    if not text:
        print("缺少文本", file=sys.stderr)
        return 1

    home = os.environ.get("TTS_HOME")
    if not home:
        print("缺少 TTS_HOME（应由 say.sh 注入）", file=sys.stderr)
        return 1
    repo = os.path.join(home, "CosyVoice")
    profile = PROFILES[args.profile]
    api = profile["api"]
    model_dir = os.environ.get("TTS_MODEL") or os.path.join(home, "pretrained_models", profile["dir"])
    if not os.path.isdir(model_dir):
        print(f"模型缺失：{model_dir}（profile={args.profile}）", file=sys.stderr)
        return 2

    sys.path.insert(0, repo)

    import torch
    import torchaudio
    from cosyvoice.cli.cosyvoice import AutoModel

    tones = TONES_SMALL if api == "instruct" else TONES_FULL
    instruct = args.instruct or tones[args.tone]
    if args.instruct and not instruct.rstrip().endswith("<|endofprompt|>"):
        instruct = instruct + "<|endofprompt|>"

    t0 = time.time()
    cosyvoice = AutoModel(model_dir=model_dir)
    load = time.time() - t0

    t1 = time.time()
    if api == "instruct2":
        prompt = args.prompt or os.path.join(repo, "asset", VOICES[args.voice])
        chunks = [
            j["tts_speech"]
            for j in cosyvoice.inference_instruct2(
                text, instruct, prompt, stream=False, speed=args.speed
            )
        ]
    else:
        chunks = [
            j["tts_speech"]
            for j in cosyvoice.inference_instruct(
                text, args.speaker, instruct, stream=False, speed=args.speed
            )
        ]
    speech = torch.cat(chunks, dim=1)
    synth = time.time() - t1

    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    torchaudio.save(out, speech, cosyvoice.sample_rate)

    duration = speech.shape[1] / cosyvoice.sample_rate
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 ** 3)
    print(
        json.dumps(
            {
                "out": out,
                "profile": args.profile,
                "audio_seconds": round(duration, 2),
                "synth_seconds": round(synth, 1),
                "load_seconds": round(load, 1),
                "rtf": round(synth / duration, 2) if duration else None,
                "peak_rss_gb": round(peak, 2),
                "tone": "custom" if args.instruct else args.tone,
                "speed": args.speed,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )

    if args.play:
        os.system(f'afplay "{out}"')
    return 0


if __name__ == "__main__":
    sys.exit(main())
