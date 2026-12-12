#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

echo "[1/4] workspace typecheck"
(cd apps && bun run typecheck)

echo "[2/4] webapp build"
(cd apps && bun run webapp:build)

# 应用根 = OpenCode 的 ~，可由 APP_ROOT 覆盖；源码期默认 <仓库>/.OrangeAI（gitignore）
APP_ROOT="${APP_ROOT:-$ROOT/.OrangeAI}"
mkdir -p "$APP_ROOT"

# 首次启动：出厂配置模板复制到 <应用根>/.config/opencode（opencode 官方约定），不覆盖已有。
CONFIG_DIR="$APP_ROOT/.config/opencode"
if [ ! -f "$CONFIG_DIR/opencode.json" ]; then
  mkdir -p "$CONFIG_DIR"
  cp -R "$ROOT/apps/server/resources/.config/opencode/." "$CONFIG_DIR/"
fi

echo "[3/4] restart :34100"
PIDS="$(lsof -ti tcp:34100 2>/dev/null || true)"
if [ -n "$PIDS" ]; then
  echo "$PIDS" | xargs kill 2>/dev/null || true
  for _ in $(seq 1 20); do
    lsof -ti tcp:34100 >/dev/null 2>&1 || break
    sleep 0.2
  done
  PIDS="$(lsof -ti tcp:34100 2>/dev/null || true)"
  if [ -n "$PIDS" ]; then
    echo "$PIDS" | xargs kill -9 2>/dev/null || true
  fi
fi

mkdir -p "$APP_ROOT/logs"
export APP_ROOT="$APP_ROOT"
export WEB_APP="$ROOT/apps/web/dist"
export PORT=34100
# 产品版本由 launcher 注入；dev 从版本事实源读取，规范格式 000.003.003。
DEV_VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' "$ROOT/scripts/versions/macos.json" | head -1)"
export APP_VERSION="${DEV_VERSION:-000.003.003}"

echo "[4/4] launch server (watch) + web watcher"
# 停掉旧的 web watcher，避免多个监听器重复重建
if [ -f "$APP_ROOT/logs/watch-web.pid" ]; then
  OLD_WATCH="$(cat "$APP_ROOT/logs/watch-web.pid" 2>/dev/null || true)"
  if [ -n "$OLD_WATCH" ]; then kill "$OLD_WATCH" 2>/dev/null || true; fi
fi
# web 源码变化 -> 自动重建 dist（server 托管），刷新浏览器即可看到更新
nohup bun scripts/watch-web.ts >"$APP_ROOT/logs/watch-web.log" 2>&1 &
echo $! >"$APP_ROOT/logs/watch-web.pid"
# server 源码变化 -> bun --watch 自动重启
nohup bun --watch apps/server/src/index.ts >"$APP_ROOT/logs/server.log" 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" >"$APP_ROOT/logs/server.pid"

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:34100/health >/dev/null 2>&1; then
    echo "running pid=$SERVER_PID http://127.0.0.1:34100/"
    exit 0
  fi
  sleep 0.25
done

echo "server failed to start"
tail -n 60 "$APP_ROOT/logs/server.log" || true
exit 1
