#!/usr/bin/env bash
# 初始化一个视频项目：目录结构 + script.json 骨架
set -euo pipefail
PROJ="${1:-$PWD/video}"
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/kit" && pwd)"
TPL="$(cd "$(dirname "${BASH_SOURCE[0]}")/../templates" && pwd)"
mkdir -p "$PROJ/.tmp/tts" "$PROJ/dist"
[ -f "$PROJ/script.json" ] || cp "$TPL/script.json" "$PROJ/script.json"
ln -sfn "$KIT" "$PROJ/build"
printf '项目已就绪：%s\n  1) 改 script.json 的台词\n  2) %s/scripts/make.sh %s\n' "$PROJ" "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" "$PROJ"
