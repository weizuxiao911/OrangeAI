#!/bin/bash
# 橙子AI · macOS 首次打开 / 升级
# 双击后把橙子AI复制到「应用程序」，清除下载隔离并启动。
# 不需要管理员密码：优先装到 /Applications（管理员可写），不可写时退回 ~/Applications。

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SOURCE="$SCRIPT_DIR/橙子AI.app"
APP_NAME="橙子AI.app"

# 安装目录：可用 ORANGEAI_INSTALL_DIR 覆盖（测试或自定义位置）。
if [ -n "${ORANGEAI_INSTALL_DIR:-}" ]; then
  TARGET_DIR="$ORANGEAI_INSTALL_DIR"
elif [ -w /Applications ]; then
  TARGET_DIR="/Applications"
else
  TARGET_DIR="$HOME/Applications"
fi
TARGET="$TARGET_DIR/$APP_NAME"

say() {
  printf '%s\n' "$1"
}

alert() {
  /usr/bin/osascript - "$1" "$2" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  display alert (item 1 of argv) message (item 2 of argv) as warning
end run
APPLESCRIPT
}

# 已安装的旧版本正在运行：先退出再替换，避免覆盖正在使用的程序。
quit_running() {
  /usr/bin/pgrep -x "OrangeAI-tray" >/dev/null 2>&1 || return 0
  say "正在退出已运行的橙子AI…"
  /usr/bin/osascript -e 'tell application id "ai.orangeai.desktop" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 24); do
    /usr/bin/pgrep -x "OrangeAI-tray" >/dev/null 2>&1 || return 0
    sleep 0.25
  done
  /usr/bin/pkill -TERM -x "OrangeAI-tray" 2>/dev/null || true
  for _ in $(seq 1 12); do
    /usr/bin/pgrep -x "OrangeAI-tray" >/dev/null 2>&1 || return 0
    sleep 0.25
  done
  /usr/bin/pkill -KILL -x "OrangeAI-tray" 2>/dev/null || true
}

if [ ! -d "$SOURCE" ]; then
  alert "找不到橙子AI.app" "请确认本脚本和橙子AI.app在同一个磁盘映像里，不要单独移动脚本。"
  exit 1
fi

quit_running
mkdir -p "$TARGET_DIR" 2>/dev/null || true

if [ -e "$TARGET" ]; then
  say "替换旧版本：$TARGET"
  if ! /bin/rm -rf "$TARGET"; then
    alert "安装失败" "无法替换旧版本，请手动删除「$TARGET」后重试。"
    exit 1
  fi
fi

say "正在安装到 $TARGET …"
if ! /usr/bin/ditto "$SOURCE" "$TARGET"; then
  # /Applications 不可写（非管理员账号）时退回用户目录再试一次。
  if [ "$TARGET_DIR" = "/Applications" ]; then
    TARGET_DIR="$HOME/Applications"
    TARGET="$TARGET_DIR/$APP_NAME"
    mkdir -p "$TARGET_DIR"
    say "「应用程序」不可写，改安装到 $TARGET …"
    if ! /usr/bin/ditto "$SOURCE" "$TARGET"; then
      alert "安装失败" "复制失败，可以手动把橙子AI.app拖进「应用程序」文件夹。"
      exit 1
    fi
  else
    alert "安装失败" "复制失败，可以手动把橙子AI.app拖进「应用程序」文件夹。"
    exit 1
  fi
fi

# 清除下载隔离：否则系统会以「无法验证开发者」拦下未公证的应用。
/usr/bin/xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

say "安装完成，正在启动橙子AI…"
/usr/bin/open "$TARGET"
say "橙子AI 已启动，可以推出磁盘映像了。"
