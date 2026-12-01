#!/usr/bin/env bash
# 生成中文语音。用法见 SKILL.md。
#   say.sh "文本" [--tone gentle] [--speed 0.92] [--out out/tts.wav] [--play]
#   say.sh --check     # 只探测安装状态，输出一行 JSON，不合成
# 退出码：0 成功 / 2 资源缺失 / 3 已降级为系统 say

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"

model_dir_for() {
  case "$1" in
    full) printf '%s' "$TTS_MODEL_FULL" ;;
    small) printf '%s' "$TTS_MODEL_SMALL" ;;
    *) return 1 ;;
  esac
}

profile_ready() {
  local dir
  dir="$(model_dir_for "$1")" || return 1
  if [ -x "$TTS_PY" ] && [ -d "$dir" ] && [ -f "$dir/llm.pt" ]; then
    return 0
  fi
  return 1
}

ready_profiles() {
  local p out=""
  for p in full small; do
    if profile_ready "$p"; then out="$out $p"; fi
  done
  printf '%s' "${out# }"
}

CHECK=""
if [ "${1:-}" = "--check" ] || [ "${1:-}" = "--status" ]; then
  CHECK="1"
  shift
fi

if [ -n "$CHECK" ]; then
  READY="$(ready_profiles)"
  if [ -z "$READY" ]; then
    printf '{"ready":false,"profiles":[],"tts_home":"%s","hint":"%s/setup.sh --profile full"}\n' "$TTS_HOME" "$SCRIPT_DIR"
    exit 2
  fi
  DEFAULT_PROFILE="${READY%% *}"
  printf '{"ready":true,"profiles":"%s","default_profile":"%s","tts_home":"%s"}\n' "$READY" "$DEFAULT_PROFILE" "$TTS_HOME"
  exit 0
fi

TEXT="${1:-}"
if [ $# -gt 0 ]; then shift; fi

PROFILE="${TTS_PROFILE:-auto}"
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
  if [ "$PROFILE" = "auto" ]; then
    PROFILE="full"
  fi
else
  if [ "$PROFILE" = "auto" ]; then
    if profile_ready full; then
      PROFILE="full"
    elif profile_ready small; then
      PROFILE="small"
    fi
  fi
  case "$PROFILE" in
    full | small) MODEL_DIR="$(model_dir_for "$PROFILE")" ;;
    auto) MODEL_DIR="" ;;
    *) echo "[语音播报] 未知 profile：${PROFILE}（auto|full|small）" >&2; exit 1 ;;
  esac
fi
export TTS_MODEL="$MODEL_DIR"

if [ ! -x "$TTS_PY" ] || [ ! -d "$MODEL_DIR" ]; then
  if [ -n "$FALLBACK" ]; then
    echo "[语音播报] 资源未就绪，降级为系统 say（音质较差）。" >&2
    say -v Tingting "$TEXT"
    exit 3
  fi
  echo "[语音播报] 资源未就绪：${TTS_HOME}（profile=${PROFILE}）" >&2
  AVAILABLE="$(ready_profiles)"
  if [ -n "$AVAILABLE" ]; then
    echo "[语音播报] 已安装的档位：${AVAILABLE}，可用 --profile 指定。" >&2
  else
    echo "[语音播报] 请先运行：$SCRIPT_DIR/setup.sh（或加 --fallback 用系统 say）" >&2
  fi
  exit 2
fi

ARGS=("$TEXT" --profile "$PROFILE" --tone "$TONE" --speed "$SPEED" --out "$OUT" --voice "$VOICE" --speaker "$SPEAKER")
[ -n "$INSTRUCT" ] && ARGS+=(--instruct "$INSTRUCT")
[ -n "$PROMPT" ] && ARGS+=(--prompt "$PROMPT")
[ -n "$PLAY" ] && ARGS+=("$PLAY")

exec "$TTS_PY" "$SCRIPT_DIR/tts.py" "${ARGS[@]}"
