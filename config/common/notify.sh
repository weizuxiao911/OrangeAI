#!/usr/bin/env bash
# 系统通知 + 提示音（macOS）。可被 MCP server / 定时任务脚本复用。
#   notify.sh "正文" [--title "橙子🍊 提醒"] [--sound Glass] [--dialog]
# 依赖：osascript（系统通知）、afplay（提示音）。无第三方依赖。

set -euo pipefail

MSG="${1:-时间到了，该走了。}"
if [ $# -ge 1 ]; then shift 1; fi

TITLE="橙子🍊 提醒"
SOUND="Glass"
DIALOG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --title) TITLE="$2"; shift 2 ;;
    --sound) SOUND="$2"; shift 2 ;;
    --dialog) DIALOG="1"; shift ;;
    *) echo "未知参数：$1" >&2; exit 1 ;;
  esac
done

notify() {
  osascript -e "display notification \"$MSG\" with title \"$TITLE\" sound name \"$SOUND\"" || true
}

if [ -n "$DIALOG" ]; then
  # 强弹窗：抢焦点，一定可见；45 秒无人处理自动消失
  osascript -e "display dialog \"$MSG\" with title \"$TITLE\" buttons {\"知道了\"} default button \"知道了\" giving up after 45" || true
else
  notify &
fi

# 提示音
afplay "/System/Library/Sounds/$SOUND.aiff" 2>/dev/null || true
