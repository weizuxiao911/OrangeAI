#!/usr/bin/env bash
# 自举：安装缺失依赖。幂等。只在 SOP 取得用户同意后调用。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

if [[ "${1:-}" == "--check" ]]; then
  exec python3 "$HERE/check.py"
fi

echo "[douyin-capture] 开始探测依赖…" >&2
python3 "$HERE/check.py" >&2 || true

if ! python3 -c 'import playwright' >/dev/null 2>&1; then
  echo "[douyin-capture] 安装 playwright (Python)…" >&2
  python3 -m pip install --user playwright
fi

# 没有系统 Chrome 时才下载 Playwright 自带浏览器
if ! python3 - "$HERE" <<'PY' >/dev/null 2>&1
import os, sys
sys.path.insert(0, '/')
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
if os.path.exists(CHROME):
    raise SystemExit(0)
root = os.path.expanduser('~/.cache/ms-playwright')
if os.path.isdir(root) and any(n.startswith('chromium') for n in os.listdir(root)):
    raise SystemExit(0)
raise SystemExit(1)
PY
then
  echo "[douyin-capture] 安装 chromium（体积较大，请耐心）…" >&2
  python3 -m playwright install chromium
fi

echo "[douyin-capture] 安装完成，复检：" >&2
exec python3 "$HERE/check.py"
