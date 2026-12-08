#!/usr/bin/env bash
# 橙子AI · macOS 卸载
#
#   curl -fsSL https://raw.githubusercontent.com/weizuxiao911/OrangeAI/dev/scripts/uninstall.sh | bash
#
# 默认交互确认；-y / ORANGEAI_YES=1 跳过确认；--dry-run 只预览不删除。
# 只删除「应用本体 + 应用数据」，保留用户项目目录 ~/Documents/橙子AI。
set -euo pipefail

say() { printf '\033[1;33m[橙子AI]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[橙子AI]\033[0m %s\n' "$*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || fail "这个脚本只支持 macOS。Windows 请在「设置 → 应用」中卸载，并手动删除 D:/.OrangeAI（无 D 盘时为 %USERPROFILE%/.OrangeAI）。"

ASSUME_YES=0
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASSUME_YES=1 ;;
    --dry-run|-n) DRY_RUN=1 ;;
  esac
done
[[ "${ORANGEAI_YES:-}" == "1" ]] && ASSUME_YES=1
[[ "${ORANGEAI_DRY_RUN:-}" == "1" ]] && DRY_RUN=1

APP_NAME="橙子AI"
app_candidates=(
  "/Applications/$APP_NAME.app"
  "$HOME/Applications/$APP_NAME.app"
)
data_dir="${APP_ROOT:-$HOME/.OrangeAI}"
projects_dir="$HOME/Documents/橙子AI"

# 收集实际存在的目标
targets=()
for candidate in "${app_candidates[@]}"; do
  [[ -e "$candidate" ]] && targets+=("$candidate")
done
[[ -e "$data_dir" ]] && targets+=("$data_dir")

if [[ ${#targets[@]} -eq 0 ]]; then
  say "没有找到已安装的橙子AI（应用或数据目录），无需卸载。"
  exit 0
fi

say "将删除以下内容："
for target in "${targets[@]}"; do
  printf '  - %s\n' "$target"
done
say "保留用户项目：${projects_dir}（不会被删除）"

if [[ "$DRY_RUN" -eq 1 ]]; then
  say "--dry-run：仅预览，未删除任何内容。"
  exit 0
fi

if [[ "$ASSUME_YES" -ne 1 ]]; then
  printf '确认删除？[y/N] '
  read -r reply || fail "未获得确认，已取消。"
  [[ "$reply" == "y" || "$reply" == "Y" ]] || { say "已取消，未删除任何内容。"; exit 0; }
fi

# 结束正在运行的服务 / 应用
pkill -f "$APP_NAME.app/Contents/" 2>/dev/null || true
pkill -f "apps/server/src/index.ts" 2>/dev/null || true

for target in "${targets[@]}"; do
  say "删除 $target"
  rm -rf "$target" || fail "删除失败：$target（可手动删除）"
done

say "卸载完成。用户项目已保留：${projects_dir}"
