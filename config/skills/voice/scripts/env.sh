#!/usr/bin/env bash
# 解析本地 TTS 的资产根与解释器路径，供其他脚本 source。
# 优先级：CHENGZI_TTS_HOME > CHENGZI_DATA_ROOT/tts > 仓库 .data/tts > 技能目录 .tts

set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ASSETS_LIB="$SKILL_DIR/../../common/assets.sh"
# shellcheck source=../../common/assets.sh
. "$ASSETS_LIB"

# TTS 资产跨版本共享：显式目录 → 共享登记 → 默认资产根 → 数据根 → 项目 .data/tts。
tts_candidate_ready() {
  [ -x "$1/venv/bin/python" ] && [ -d "$1/pretrained_models" ]
}

resolve_tts_home() {
  local result
  # asset_resolve 会按通用 kind 规则找可用目录并写共享登记；
  # 找不到时仍会打印首选落点，退出码 2 不让 set -e 中断。
  result="$(asset_resolve tts tts_candidate_ready "$SKILL_DIR/.tts")" || true
  printf '%s' "$result"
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
