/**
 * 更新安装脚本模板。
 *
 * 脚本由 server 写入 <APP_ROOT>/tmp/updates/<version>/ 后脱离父进程执行：
 * 1. 等待旧的桌面壳进程退出（壳退出时会带走内置 server）；
 * 2. macOS 挂载 dmg、校验版本、替换当前应用包并重新打开；
 * 3. Windows 结束旧进程、静默运行 NSIS 安装包并重新启动。
 *
 * 测试钩子（仅脚本运行环境变量，不由接口暴露）：
 * - ORANGEAI_UPDATE_SILENT=1：不弹系统对话框；
 * - ORANGEAI_UPDATE_LAUNCH=<命令>：替换 macOS 重新启动用的 open。
 */

export const MAC_UPDATE_SCRIPT = `#!/bin/bash
# 橙子AI 更新脚本：替换当前应用包并重新启动（由运行时生成）。
set -u

DMG="$1"
TARGET="$2"
SHELL_PID="$3"
VERSION="$4"
LOG="$5"

say() { printf '%s %s\\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1"; }
exec >> "$LOG" 2>&1

alert() {
  if [ "$ORANGEAI_UPDATE_SILENT" = "1" ]; then return 0; fi
  /usr/bin/osascript - "$1" "$2" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  display alert (item 1 of argv) message (item 2 of argv) as warning
end run
APPLESCRIPT
}

fail() {
  say "更新失败：$1"
  alert "橙子AI 更新失败" "$1 也可以到发布页重新下载安装。"
  exit 1
}

say "开始更新到 \${VERSION}：\${DMG} -> \${TARGET}"

# 等待旧桌面壳退出；超时后主动结束它。
waited=0
while kill -0 "$SHELL_PID" 2>/dev/null && [ "$waited" -lt 120 ]; do
  sleep 0.25
  waited=$((waited + 1))
done
if kill -0 "$SHELL_PID" 2>/dev/null; then
  kill -TERM "$SHELL_PID" 2>/dev/null || true
  waited=0
  while kill -0 "$SHELL_PID" 2>/dev/null && [ "$waited" -lt 40 ]; do
    sleep 0.25
    waited=$((waited + 1))
  done
  kill -KILL "$SHELL_PID" 2>/dev/null || true
  sleep 0.5
fi

MKTMP="$TMPDIR"
[ -n "$MKTMP" ] || MKTMP=/tmp
MOUNT="$(/usr/bin/mktemp -d "$MKTMP/orangeai-update.XXXXXX")" || fail "无法创建临时目录。"
cleanup() {
  /usr/bin/hdiutil detach "$MOUNT" >/dev/null 2>&1 || true
  rmdir "$MOUNT" >/dev/null 2>&1 || true
}
trap cleanup EXIT

/usr/bin/hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MOUNT" >/dev/null 2>&1 \\
  || fail "无法打开更新包。"

SOURCE="$(/usr/bin/find "$MOUNT" -maxdepth 1 -name '*.app' -print -quit)"
[ -n "$SOURCE" ] || fail "更新包里没有找到应用。"
[ -f "$SOURCE/Contents/Info.plist" ] || fail "更新包里的应用不完整。"

GOT="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$SOURCE/Contents/Info.plist" 2>/dev/null || true)"
if [ -n "$GOT" ] && [ "$GOT" != "$VERSION" ]; then
  fail "更新包版本是 \${GOT}，与目标版本 \${VERSION} 不一致。"
fi

PARENT="$(/usr/bin/dirname "$TARGET")"
STAGE="$PARENT/.橙子AI-update-$$.app"
BACKUP="$PARENT/.橙子AI-backup-$$.app"
rm -rf "$STAGE" "$BACKUP" 2>/dev/null || true

/usr/bin/ditto "$SOURCE" "$STAGE" || fail "复制新版本失败（应用目录可能需要管理员权限）。"
/usr/bin/xattr -dr com.apple.quarantine "$STAGE" >/dev/null 2>&1 || true

if [ -e "$TARGET" ]; then
  /bin/mv "$TARGET" "$BACKUP" || { rm -rf "$STAGE"; fail "无法替换旧版本（应用目录不可写）。"; }
fi
if ! /bin/mv "$STAGE" "$TARGET"; then
  if [ -e "$BACKUP" ]; then /bin/mv "$BACKUP" "$TARGET" 2>/dev/null || true; fi
  rm -rf "$STAGE" 2>/dev/null || true
  fail "无法安装新版本，已尝试恢复旧版本。"
fi

say "已替换应用包"
rm -rf "$BACKUP" 2>/dev/null || true

/usr/bin/hdiutil detach "$MOUNT" >/dev/null 2>&1 || true
rmdir "$MOUNT" >/dev/null 2>&1 || true
trap - EXIT
rm -f "$DMG" 2>/dev/null || true

LAUNCH="$ORANGEAI_UPDATE_LAUNCH"
[ -n "$LAUNCH" ] || LAUNCH=/usr/bin/open
"$LAUNCH" "$TARGET" >/dev/null 2>&1 || fail "新版本已安装，但自动启动失败，请手动打开橙子AI。"
say "更新完成"
exit 0
`

export const WINDOWS_UPDATE_SCRIPT = `# 橙子AI 更新脚本：结束旧进程、静默安装新版本并重新启动（由运行时生成）。
param(
  [Parameter(Mandatory=$true)][string]$Setup,
  [Parameter(Mandatory=$true)][string]$TargetExe,
  [Parameter(Mandatory=$true)][int]$ShellPid,
  [Parameter(Mandatory=$true)][int]$ServerPid,
  [Parameter(Mandatory=$true)][string]$Version,
  [Parameter(Mandatory=$true)][string]$LogPath
)
$ErrorActionPreference = "Stop"

function Write-Log([string]$Message) {
  $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
  try { Add-Content -Path $LogPath -Value "[$stamp] $Message" -Encoding UTF8 } catch { }
}

function Show-Failure([string]$Message) {
  Write-Log "更新失败：$Message"
  try {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("橙子AI 更新失败：$Message。可到发布页手动下载安装。", "橙子AI 更新失败", "OK", "Warning") | Out-Null
  } catch { }
}

try {
  Write-Log "开始更新到 $Version：$Setup -> $TargetExe"
  # 给 HTTP 响应留出发送时间
  Start-Sleep -Milliseconds 1200

  foreach ($procId in @($ShellPid, $ServerPid)) {
    if ($procId -gt 0) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
  }
  Start-Sleep -Milliseconds 800

  $install = Start-Process -FilePath $Setup -ArgumentList "/S" -PassThru -Wait
  if ($install.ExitCode -ne 0) { throw "安装器退出码 $($install.ExitCode)" }
  Start-Sleep -Milliseconds 800

  if (-not (Test-Path $TargetExe)) { throw "安装后未找到 $TargetExe" }
  Start-Process -FilePath $TargetExe
  Write-Log "更新完成"
  exit 0
} catch {
  Show-Failure "$($_.Exception.Message)"
  exit 1
}
`
