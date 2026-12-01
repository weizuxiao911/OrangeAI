#!/usr/bin/env bash
# 自检：磁盘、冷/热加载、RTF、峰值内存。用法：scripts/bench.sh [--check]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"

if [ "${1:-}" = "--check" ]; then
  exec "$SCRIPT_DIR/say.sh" --check
fi

if ! "$SCRIPT_DIR/say.sh" --check >/dev/null 2>&1; then
  echo "资源未就绪：${TTS_HOME}（先运行 scripts/setup.sh）" >&2
  exit 2
fi

echo "=== 磁盘 ==="
du -sh "$TTS_HOME" "$TTS_MODEL_FULL" "$TTS_MODEL_SMALL" "$TTS_VENV" 2>/dev/null || true

OUT_DIR="$TTS_HOME/bench"
mkdir -p "$OUT_DIR"

echo "=== 第 1 次（冷/半冷启动） ==="
"$SCRIPT_DIR/say.sh" "都七点了，别忙了，收拾收拾回家吧。" --tone gentle --speed 0.92 --out "$OUT_DIR/cold.wav"

echo "=== 第 2 次（文件已在页缓存） ==="
"$SCRIPT_DIR/say.sh" "都七点了，别忙了，收拾收拾回家吧。" --tone gentle --speed 0.92 --out "$OUT_DIR/warm.wav"

echo "=== 结论口径 ==="
echo "RTF > 1 表示「合成比播放慢」，定时场景必须预生成 wav。"
