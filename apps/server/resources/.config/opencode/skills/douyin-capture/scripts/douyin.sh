#!/usr/bin/env bash
# 统一入口：check / fetch / bootstrap / transcribe / api
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CMD="${1:-}"; shift || true

case "$CMD" in
  check)      exec python3 "$HERE/check.py" "$@" ;;
  bootstrap)  exec bash "$HERE/bootstrap.sh" "$@" ;;
  fetch)      exec python3 "$HERE/fetch.py" "$@" ;;
  api)        exec python3 "$HERE/api_fetch.py" "$@" ;;
  transcribe) exec python3 "$HERE/transcribe.py" "$@" ;;
  *)
    echo "用法: douyin.sh {check|bootstrap|fetch|api|transcribe} [参数...]" >&2
    exit 64
    ;;
esac
