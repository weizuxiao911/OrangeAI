#!/usr/bin/env bash
# 生成中文语音。用法见 SKILL.md。
#   say.sh "文本" [--tone gentle] [--speed 0.92] [--out out/tts.wav] [--play]
# 退出码：0 成功 / 2 资源缺失 / 3 已降级为系统 say

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"

TEXT="${1:-}"
if [ $# -gt 0 ]; then shift; fi

PROFILE="${TTS_PROFILE:-full}"
TONE="gentle"
SPEAKER="中文女"
SPEED="1.0"
OUT="$TTS_HOME/out/tts.wav"
PLAY=""
INSTRUCT=""
VOICE="default"
PROMPT=""
FALLBACK=""

while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --speaker) SPEAKER="$2"; shift 2 ;;
    --tone) TONE="$2"; shift 2 ;;
    --speed) SPEED="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --instruct) INSTRUCT="$2"; shift 2 ;;
    --voice) VOICE="$2"; shift 2 ;;
    --prompt) PROMPT="$2"; shift 2 ;;
    --play) PLAY="--play"; shift ;;
    --fallback) FALLBACK="1"; shift ;;
    *) echo "未知参数：$1" >&2; exit 1 ;;
  esac
done

if [ -z "$TEXT" ]; then
  echo "用法：say.sh \"文本\" [--tone gentle] [--speed 0.92] [--out out/tts.wav] [--play]" >&2
  exit 1
fi

if [ -n "${TTS_MODEL:-}" ]; then
  MODEL_DIR="$TTS_MODEL"
elif [ "$PROFILE" = "small" ]; then
  MODEL_DIR="$TTS_MODEL_SMALL"
else
  MODEL_DIR="$TTS_MODEL_FULL"
fi
export TTS_MODEL="$MODEL_DIR"

if [ ! -x "$TTS_PY" ] || [ ! -d "$MODEL_DIR" ]; then
  if [ -n "$FALLBACK" ]; then
    echo "[语音播报] 资源未就绪，降级为系统 say（音质较差）。" >&2
    say -v Tingting "$TEXT"
    exit 3
  fi
  echo "[语音播报] 资源未就绪：$TTS_HOME" >&2
  echo "[语音播报] 请先运行：$SCRIPT_DIR/setup.sh" >&2
  exit 2
fi

ARGS=("$TEXT" --profile "$PROFILE" --tone "$TONE" --speed "$SPEED" --out "$OUT" --voice "$VOICE" --speaker "$SPEAKER")
[ -n "$INSTRUCT" ] && ARGS+=(--instruct "$INSTRUCT")
[ -n "$PROMPT" ] && ARGS+=(--prompt "$PROMPT")
[ -n "$PLAY" ] && ARGS+=("$PLAY")

exec "$TTS_PY" "$SCRIPT_DIR/tts.py" "${ARGS[@]}"
