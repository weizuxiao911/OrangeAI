#!/usr/bin/env bash
# 解析本地 TTS 的资产根与解释器路径，供其他脚本 source。
# 优先级：CHENGZI_TTS_HOME > CHENGZI_DATA_ROOT/tts > 仓库 .data/tts > 技能目录 .tts

set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ASSETS_LIB="$SKILL_DIR/../../lib/assets.sh"
# shellcheck source=../../lib/assets.sh
. "$ASSETS_LIB"

# TTS 资产跨版本共享：显式目录 → 共享登记 → 默认资产根 → 数据根 → 项目 .data/tts。
tts_candidate_ready() {
  [ -x "$1/venv/bin/python" ] && [ -d "$1/pretrained_models" ]
}

resolve_tts_home() {
  local candidate
  local first=""
  while IFS= read -r candidate; do
    [ -n "$first" ] || first="$candidate"
    if tts_candidate_ready "$candidate"; then
      printf '%s' "$candidate"
      return
    fi
  done < <(asset_candidates tts "$SKILL_DIR/.tts")
  printf '%s' "$first"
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
