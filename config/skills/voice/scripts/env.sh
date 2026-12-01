#!/usr/bin/env bash
# 解析本地 TTS 的资产根与解释器路径，供其他脚本 source。
# 优先级：CHENGZI_TTS_HOME > CHENGZI_DATA_ROOT/tts > 仓库 .data/tts > 技能目录 .tts

set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

resolve_tts_home() {
  if [ -n "${CHENGZI_TTS_HOME:-}" ]; then
    printf '%s' "$CHENGZI_TTS_HOME"
    return
  fi
  if [ -n "${CHENGZI_DATA_ROOT:-}" ]; then
    printf '%s' "$CHENGZI_DATA_ROOT/tts"
    return
  fi
  local dir="$SKILL_DIR"
  while [ "$dir" != "/" ]; do
    if [ -d "$dir/.data" ] || [ -f "$dir/package.json" ]; then
      printf '%s' "$dir/.data/tts"
      return
    fi
    dir="$(dirname "$dir")"
  done
  printf '%s' "$SKILL_DIR/.tts"
}

TTS_HOME="$(resolve_tts_home)"
TTS_VENV="$TTS_HOME/venv"
TTS_PY="$TTS_VENV/bin/python"
TTS_REPO="$TTS_HOME/CosyVoice"
TTS_MODEL_FULL="$TTS_HOME/pretrained_models/CosyVoice2-0.5B"
TTS_MODEL_SMALL="$TTS_HOME/pretrained_models/CosyVoice-300M-Instruct"
TTS_ASSET="$TTS_REPO/asset"

export TTS_HOME TTS_VENV TTS_PY TTS_REPO TTS_ASSET
export TTS_MODEL_FULL TTS_MODEL_SMALL
export HF_HOME="$TTS_HOME/hf"
export MODELSCOPE_CACHE="$TTS_HOME/ms"
export PYTHONUNBUFFERED=1
