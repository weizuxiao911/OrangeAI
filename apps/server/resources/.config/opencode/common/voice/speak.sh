#!/bin/bash
# 语音播报（默认 CosyVoice2）：合成后立即播放；合成失败时退回系统 say。
#
#   speak.sh "要播报的文字"
#
# 环境变量见 speak.py；COSYVOICE_REPO 指向 CosyVoice 仓库（含虚拟环境与模型）。
set -euo pipefail

TEXT="${1:-}"
if [ -z "$TEXT" ]; then
  echo "用法: speak.sh <文字>" >&2
  exit 1
fi

ROOT="${COSYVOICE_REPO:-$HOME/.OrangeAI/projects/139f73a7/.tmp/tts/cosyvoice-repo}"
PY="${COSYVOICE_PYTHON:-$ROOT/.venv/bin/python}"
OUT="${TMPDIR:-/tmp}/orange-voice-$$.wav"
HERE="$(cd "$(dirname "$0")" && pwd)"

cleanup() { rm -f "$OUT"; }
trap cleanup EXIT

if [ -x "$PY" ] && "$PY" "$HERE/speak.py" --text "$TEXT" --out "$OUT" >/dev/null 2>&1 && [ -s "$OUT" ]; then
  afplay "$OUT"
else
  echo "CosyVoice2 不可用，改用系统语音" >&2
  say "$TEXT"
fi
