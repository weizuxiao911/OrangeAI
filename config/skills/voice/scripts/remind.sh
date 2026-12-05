#!/usr/bin/env bash
# 到点提醒：系统通知 + 提示音 + 播放语音。
#   remind.sh <wav> ["通知正文"] [--sound Glass] [--title "橙子🍊 提醒"] [--dialog]
# 通知与提示音复用 config/common/notify.sh，不重复实现 osascript/afplay。

set -euo pipefail

WAV="${1:-}"
MSG="${2:-时间到了，该走了。}"
if [ $# -ge 2 ]; then shift 2; elif [ $# -eq 1 ]; then shift 1; fi

TITLE="橙子🍊 提醒"
SOUND="Glass"
DIALOG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sound) SOUND="$2"; shift 2 ;;
    --title) TITLE="$2"; shift 2 ;;
    --dialog) DIALOG="1"; shift ;;
    *) echo "未知参数：$1" >&2; exit 1 ;;
  esac
done

if [ -z "$WAV" ] || [ ! -f "$WAV" ]; then
  echo "缺少音频文件：${WAV:-<空>}" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NOTIFY_SH="$(cd "$SCRIPT_DIR/../../.." && pwd)/common/notify.sh"

# 系统通知 + 提示音（复用公共脚本）
NOTIFY_ARGS=("$MSG" "--title" "$TITLE" "--sound" "$SOUND")
[ -n "$DIALOG" ] && NOTIFY_ARGS+=(--dialog)
bash "$NOTIFY_SH" "${NOTIFY_ARGS[@]}"

# 播放语音（remind 独有的部分）
afplay "$WAV"
