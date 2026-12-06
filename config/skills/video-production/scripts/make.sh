#!/usr/bin/env bash
# 一键出片：配音 → 时间轴 → 渲染 → 合成 → 自检
# 用法：bash make.sh <项目目录> [竖屏html] [横屏html]
set -euo pipefail

PROJECT="${1:?用法: make.sh <项目目录> [竖屏html] [横屏html]}"
VERT="${2:-render/index.html}"
WIDE="${3:-}"
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/kit"
PY="${PYTHON:-python3}"

cd "$PROJECT"

echo "== 1/5 配音"
[ "${SKIP_TTS:-0}" = "1" ] || "$PY" "$KIT/tts_batch.py" --project "$PROJECT"

echo "== 2/5 时间轴"
"$PY" "$KIT/timeline.py" build --project "$PROJECT"

echo "== 3/5 渲染（竖屏）"
for s in 0 1 2; do "$PY" "$KIT/render.py" --project "$PROJECT" --html "$VERT" --out frames --shard $s --shards 3 & done
wait

NAME_V="01_$(basename "$PROJECT")_竖屏"
echo "== 4/5 合成"
"$PY" "$KIT/assemble.py" audio --project "$PROJECT"
"$PY" "$KIT/assemble.py" video --project "$PROJECT" --frames frames --name "$NAME_V"
"$PY" "$KIT/assemble.py" deliver --project "$PROJECT" --title "$(basename "$PROJECT")"

if [ -n "$WIDE" ]; then
  echo "== 3b/5 渲染（横屏）"
  for s in 0 1 2; do "$PY" "$KIT/render.py" --project "$PROJECT" --html "$WIDE" --out frames_wide --shard $s --shards 3 & done
  wait
  "$PY" "$KIT/assemble.py" video --project "$PROJECT" --frames frames_wide --name "02_$(basename "$PROJECT")_横屏"
fi

echo "== 5/5 自检"
"$PY" "$KIT/audit.py" --project "$PROJECT"
