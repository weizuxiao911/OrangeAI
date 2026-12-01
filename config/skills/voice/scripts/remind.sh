#!/usr/bin/env bash
# 到点播报：系统通知 + 提示音 + 播放预生成语音。
#   remind.sh <wav> ["通知正文"] [--sound Glass] [--title "橙子🍊 提醒"] [--dialog]
# 建议由 automation 的 shell action 调用，wav 提前生成好（见 SKILL.md）。

set -euo pipefail

WAV="${1:-}"
MSG="${2:-时间到了，该走了。}"
if [ $# -ge 2 ]; then shift 2; elif [ $# -eq 1 ]; then shift 1; fi

SOUND="Glass"
TITLE="橙子🍊 提醒"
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

notify() {
  osascript -e "display notification \"$MSG\" with title \"$TITLE\" subtitle \"该走了\" sound name \"$SOUND\"" || true
}

if [ -n "$DIALOG" ]; then
  # 强弹窗：抢焦点，一定可见；45 秒无人处理自动消失
  osascript -e "display dialog \"$MSG\" with title \"$TITLE\" buttons {\"再等 10 分钟\", \"知道了\"} default button \"知道了\" with icon caution giving up after 45" || true
else
  notify &
fi

afplay "/System/Library/Sounds/$SOUND.aiff" 2>/dev/null || true
afplay "$WAV"
