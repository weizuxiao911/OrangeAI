#!/usr/bin/env python3
"""用 CosyVoice2 把一段文字合成成 wav。

必须在 CosyVoice 仓库的虚拟环境里运行（依赖 torch / torchaudio / cosyvoice）：

  <repo>/.venv/bin/python speak.py --text "你好" --out /tmp/voice.wav

环境变量：
  COSYVOICE_REPO     CosyVoice 仓库目录（含 cosyvoice/ 与 third_party/）
  COSYVOICE_MODEL    模型目录，默认 <repo>/pretrained_models/CosyVoice2-0.5B
  COSYVOICE_PROMPT   参考音色 wav，默认 <repo>/asset/zero_shot_prompt.wav
  COSYVOICE_INSTRUCT 语气指令，默认亲切自然的标准普通话
"""
import argparse
import os
import sys
from pathlib import Path

DEFAULT_REPO = Path.home() / ".OrangeAI/projects/139f73a7/.tmp/tts/cosyvoice-repo"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--text", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--repo", default=os.environ.get("COSYVOICE_REPO", str(DEFAULT_REPO)))
    parser.add_argument("--model", default=os.environ.get("COSYVOICE_MODEL"))
    parser.add_argument("--prompt", default=os.environ.get("COSYVOICE_PROMPT"))
    parser.add_argument(
        "--instruct",
        default=os.environ.get(
            "COSYVOICE_INSTRUCT",
            "用标准普通话、亲切自然、有活力的语气说这句话<|endofprompt|>",
        ),
    )
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    model_dir = Path(args.model).resolve() if args.model else repo / "pretrained_models" / "CosyVoice2-0.5B"
    prompt_wav = Path(args.prompt).resolve() if args.prompt else repo / "asset" / "zero_shot_prompt.wav"
    out = Path(args.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)

    sys.path.insert(0, str(repo / "third_party" / "Matcha-TTS"))
    sys.path.insert(0, str(repo))
    os.chdir(repo)  # 模型内部有相对仓库根的路径

    import torch
    import torchaudio
    from cosyvoice.cli.cosyvoice import AutoModel

    torch.set_num_threads(max(1, min(8, os.cpu_count() or 4)))
    cosyvoice = AutoModel(model_dir=str(model_dir))
    chunks = []
    for item in cosyvoice.inference_instruct2(args.text, args.instruct, str(prompt_wav), stream=False):
        chunks.append(item["tts_speech"])
    if not chunks:
        raise RuntimeError("没有生成音频")
    wav = torch.cat(chunks, dim=1)
    torchaudio.save(str(out), wav, cosyvoice.sample_rate)
    print(f"{out} ({wav.shape[1] / cosyvoice.sample_rate:.2f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
