#!/usr/bin/env bash
# 解析本地 TTS 的资产根与解释器路径，供其他脚本 source。
# 优先级：CHENGZI_TTS_HOME > CHENGZI_DATA_ROOT/tts > 仓库 .data/tts > 技能目录 .tts

set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# TTS 资产是跨版本共享的：先找已装好的目录，再决定新安装落到哪。
# 优先级：显式 CHENGZI_TTS_HOME > 共享登记文件 > 数据根 > 应用共享目录 > 项目 .data/tts > 技能目录。
TTS_REGISTRY="${CHENGZI_TTS_REGISTRY:-${XDG_CONFIG_HOME:-$HOME/.config}/橙子AI/tts-home}"
export TTS_REGISTRY

tts_candidate_ready() {
  [ -x "$1/venv/bin/python" ] && [ -d "$1/pretrained_models" ]
}

read_tts_registry() {
  [ -f "$TTS_REGISTRY" ] || return 0
  head -n 1 "$TTS_REGISTRY" 2>/dev/null || true
}

append_candidate() {
  local value="$1"
  [ -n "$value" ] || return 0
  local existing
  for existing in "${TTS_CANDIDATES[@]:-}"; do
    [ "$existing" = "$value" ] && return 0
  done
  TTS_CANDIDATES+=("$value")
}

append_walk_candidates() {
  local dir="$1"
  while [ "$dir" != "/" ] && [ -n "$dir" ]; do
    append_candidate "$dir/.data/tts"
    dir="$(dirname "$dir")"
  done
}

resolve_tts_home() {
  TTS_CANDIDATES=()
  append_candidate "${CHENGZI_TTS_HOME:-}"
  append_candidate "$(read_tts_registry)"
  [ -n "${CHENGZI_DATA_ROOT:-}" ] && append_candidate "$CHENGZI_DATA_ROOT/tts"
  append_candidate "$HOME/Library/Application Support/橙子AI/tts"
  append_candidate "$HOME/.local/share/橙子AI/tts"
  append_candidate "$HOME/.cache/橙子AI/tts"
  append_walk_candidates "$PWD"
  append_walk_candidates "$SKILL_DIR"
  append_candidate "$SKILL_DIR/.tts"

  local candidate
  for candidate in "${TTS_CANDIDATES[@]}"; do
    if tts_candidate_ready "$candidate"; then
      printf '%s' "$candidate"
      return
    fi
  done

  # 尚未安装：优先用显式配置/共享登记/应用数据根，其次项目 .data/tts，最后技能目录。
  local registered
  registered="$(read_tts_registry)"
  if [ -n "${CHENGZI_TTS_HOME:-}" ]; then
    printf '%s' "$CHENGZI_TTS_HOME"
  elif [ -n "$registered" ]; then
    printf '%s' "$registered"
  elif [ -n "${CHENGZI_DATA_ROOT:-}" ]; then
    printf '%s' "$CHENGZI_DATA_ROOT/tts"
  elif [ -d "$PWD/.data" ]; then
    printf '%s' "$PWD/.data/tts"
  else
    printf '%s' "$SKILL_DIR/.tts"
  fi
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
