#!/bin/bash
# 橙子AI · macOS 绿色版首次打开
# 双击后请求 macOS 管理员授权：把橙子AI.app复制到「应用程序」，
# 清除下载隔离属性并用当前用户启动。之后直接从「应用程序」或菜单栏打开即可。

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SOURCE="$SCRIPT_DIR/橙子AI.app"
TARGET="/Applications/橙子AI.app"

alert() {
  /usr/bin/osascript - "$1" "$2" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  display alert (item 1 of argv) message (item 2 of argv) as warning
end run
APPLESCRIPT
}

if [ ! -d "$SOURCE" ]; then
  alert "找不到橙子AI.app" "请保证本脚本与橙子AI.app位于同一个磁盘映像中，不要单独移动脚本。"
  exit 1
fi

if /usr/bin/pgrep -x "OrangeAI-tray" >/dev/null 2>&1; then
  alert "橙子AI正在运行" "请先从菜单栏退出橙子AI，再重新双击本脚本完成安装或更新。"
  exit 1
fi

echo "正在请求管理员授权：复制橙子AI到「应用程序」并解除下载隔离…"
if ! /usr/bin/osascript - "$SOURCE" "$TARGET" <<'APPLESCRIPT'
on run argv
  set sourcePath to item 1 of argv
  set targetPath to item 2 of argv
  do shell script "/bin/rm -rf " & quoted form of targetPath & " && /usr/bin/ditto " & quoted form of sourcePath & " " & quoted form of targetPath & " && /usr/bin/xattr -dr com.apple.quarantine " & quoted form of targetPath with administrator privileges
end run
APPLESCRIPT
then
  alert "未获得授权" "需要管理员授权才能把橙子AI安装到「应用程序」。可以再次双击本脚本重试。"
  exit 1
fi

/usr/bin/open "$TARGET"
echo "橙子AI 已启动。可以推出磁盘映像。"
