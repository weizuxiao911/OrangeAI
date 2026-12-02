#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

# 本地打包默认只产出 dmg（scripts/build-desktop.sh）。
# 这个旧脚本只在显式允许时生成 .app，避免绕过默认规则。
if [ "${ALLOW_APP_BUNDLE:-0}" != "1" ]; then
  echo "本地打包默认不生成 .app；请用 scripts/build-desktop.sh 产出 dmg。" >&2
  echo "如确需 .app，设置 ALLOW_APP_BUNDLE=1 再运行。" >&2
  exit 1
fi

APP="$ROOT/橙子AI.app"
MACOS="$APP/Contents/MacOS"
RESOURCES="$APP/Contents/Resources"
BUNDLED="$RESOURCES/app"

rm -rf "$APP"
mkdir -p "$MACOS" "$RESOURCES/runtime" "$BUNDLED"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>橙子AI</string>
  <key>CFBundleDisplayName</key>
  <string>橙子AI</string>
  <key>CFBundleIdentifier</key>
  <string>ai.chengzi.desktop</string>
  <key>CFBundleVersion</key>
  <string>0.1.0</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleExecutable</key>
  <string>橙子AI</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

# Bundle the runtime, server source, static webapp and installed dependencies.
rsync -a \
  --exclude '橙子AI.app' \
  --exclude '.data' \
  --exclude '.cache' \
  --exclude '.git' \
  --exclude 'prototype' \
  --exclude 'docs' \
  --exclude 'webapp/src' \
  --exclude 'webapp/node_modules' \
  --exclude 'webapp/public' \
  --exclude 'scripts' \
  "$ROOT/server" \
  "$ROOT/config" \
  "$ROOT/versions" \
  "$ROOT/node_modules" \
  "$ROOT/package.json" \
  "$ROOT/bun.lock" \
  "$ROOT/tsconfig.base.json" \
  "$BUNDLED/"

mkdir -p "$BUNDLED/webapp"
rsync -a "$ROOT/webapp/dist" "$BUNDLED/webapp/"

BUN="$(command -v bun || true)"
if [ -z "$BUN" ]; then
  echo "bun is required to build the app bundle" >&2
  exit 1
fi
cp "$BUN" "$RESOURCES/runtime/bun"
chmod +x "$RESOURCES/runtime/bun"

cat > "$MACOS/橙子AI" <<'LAUNCHER'
#!/bin/zsh
set -e
APP="$(cd "$(dirname "$0")/../.." && pwd)"
RES="$APP/Contents/Resources"
DATA="$HOME/Library/Application Support/橙子AI"
LOG="$DATA/app.log"
mkdir -p "$DATA/.config" "$DATA/.local/share" "$DATA/.cache"

if [ ! -d "$DATA/.config/opencode" ]; then
  cp -R "$RES/app/config" "$DATA/.config/opencode"
fi

export CHENGZI_DATA_ROOT="$DATA"
export CHENGZI_CONFIG_DIR="$DATA/.config/opencode"
export CHENGZI_WORKSPACE="${CHENGZI_WORKSPACE:-$HOME/Documents/橙子AI/workspaces}"
export CHENGZI_PORT="${CHENGZI_PORT:-34096}"

cd "$RES/app"
healthy() {
  curl -fsS "http://127.0.0.1:${CHENGZI_PORT}/health" 2>/dev/null | grep -q '"status":"ok"'
}

if ! healthy; then
  BUN="$RES/runtime/bun"
  if [ ! -x "$BUN" ]; then
    BUN="$(command -v bun || true)"
  fi
  if [ -z "$BUN" ]; then
    osascript -e 'display alert "橙子AI缺少运行环境" message "请重新安装橙子AI。"' >/dev/null 2>&1 || true
    exit 1
  fi
  nohup "$BUN" "$RES/app/server/src/index.ts" >>"$LOG" 2>&1 &
  for _ in {1..80}; do
    if healthy; then break; fi
    sleep 0.25
  done
fi

if ! healthy; then
  osascript -e "display alert \"橙子AI启动失败\" message \"请查看日志：$LOG\"" >/dev/null 2>&1 || true
  exit 1
fi

open "http://127.0.0.1:${CHENGZI_PORT}/"
LAUNCHER

chmod +x "$MACOS/橙子AI"
echo "built $APP"
