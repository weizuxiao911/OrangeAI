#!/usr/bin/env bash
# 一键出片：配音 → 时间轴 → 渲染(横+竖) → 混音 → 合成 → 物料
set -euo pipefail
PROJ="${1:-$PWD}"
export VIDEO_PROJECT="$(cd "$PROJ" && pwd)"
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/kit" && pwd)"
cd "$VIDEO_PROJECT"
mkdir -p .tmp/tts .tmp/clips .tmp/clips_v dist

if [ "${SKIP_TTS:-0}" != "1" ]; then
  python3 "$KIT/tts_batch.py"
fi
python3 "$KIT/audio.py"
python3 "$KIT/render.py"
python3 "$KIT/render_v.py"
python3 "$KIT/assemble.py"
python3 "$KIT/assemble_v.py"
python3 "$KIT/cover.py"
python3 "$KIT/poster.py"
python3 "$KIT/export.py"
printf '\n完成：%s/dist\n' "$VIDEO_PROJECT"
