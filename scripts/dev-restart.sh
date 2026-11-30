#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "[1/3] workspace typecheck"
bun run typecheck

echo "[2/3] webapp build"
bun run webapp:build

echo "[3/3] restart :34096"
PIDS="$(lsof -ti tcp:34096 2>/dev/null || true)"
if [ -n "$PIDS" ]; then
  echo "$PIDS" | xargs kill 2>/dev/null || true
  for _ in $(seq 1 20); do
    lsof -ti tcp:34096 >/dev/null 2>&1 || break
    sleep 0.2
  done
  PIDS="$(lsof -ti tcp:34096 2>/dev/null || true)"
  if [ -n "$PIDS" ]; then
    echo "$PIDS" | xargs kill -9 2>/dev/null || true
  fi
fi

mkdir -p .data
nohup bun server/src/index.ts >.data/server.log 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" >.data/server.pid

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:34096/health >/dev/null 2>&1; then
    echo "running pid=$SERVER_PID http://127.0.0.1:34096/"
    exit 0
  fi
  sleep 0.25
done

echo "server failed to start"
tail -n 60 .data/server.log || true
exit 1
