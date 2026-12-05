#!/usr/bin/env bash
# 通用本地资产定位（TTS / ASR / 模型 / 工具 / 脚本）。
#
# 约定：
#   - 每个资产有一个 kind（如 tts、asr、ffmpeg）。
#   - 显式环境变量 CHENGZI_<KIND>_HOME 优先。
#   - 共享登记目录：$CHENGZI_ASSETS_REGISTRY 或 ~/.config/橙子AI/assets/<kind>，
#     内容是资产目录的绝对路径；安装器写一次，所有应用版本都能复用。
#   - 默认安装根：$CHENGZI_ASSETS_HOME、数据根/assets、macOS 应用数据/assets、
#     ~/.local/share/橙子AI/assets，按平台择一。
#
# 这个文件只负责“路径”，不判断某个 kind 是否安装完整；调用方自行校验。

asset_registry_dir() {
  printf '%s' "${CHENGZI_ASSETS_REGISTRY:-${XDG_CONFIG_HOME:-$HOME/.config}/橙子AI/assets}"
}

asset_registry_file() {
  printf '%s/%s' "$(asset_registry_dir)" "$1"
}

asset_default_root() {
  if [ -n "${CHENGZI_ASSETS_HOME:-}" ]; then
    printf '%s' "$CHENGZI_ASSETS_HOME"
    return
  fi
  if [ -n "${CHENGZI_DATA_ROOT:-}" ]; then
    printf '%s' "$CHENGZI_DATA_ROOT/assets"
    return
  fi
  if [ "$(uname -s)" = "Darwin" ]; then
    printf '%s' "$HOME/Library/Application Support/橙子AI/assets"
  else
    printf '%s' "$HOME/.local/share/橙子AI/assets"
  fi
}

asset_env_home() {
  local kind="$1"
  local name
  name="CHENGZI_$(printf '%s' "$kind" | tr '[:lower:]-' '[:upper:]_')_HOME"
  printf '%s' "${!name:-}"
}

asset_registered_home() {
  local file
  file="$(asset_registry_file "$1")"
  if [ -f "$file" ]; then
    head -n 1 "$file" 2>/dev/null || true
  fi
}

asset_register() {
  local kind="$1"
  local target="$2"
  [ -n "$kind" ] && [ -n "$target" ] || return 1
  mkdir -p "$(asset_registry_dir)"
  printf '%s\n' "$target" > "$(asset_registry_file "$kind")"
}

# 输出该 kind 的候选路径（每行一个，按优先级）；不判断是否存在。
# 额外参数会追加为最后的候选（例如某个技能自带的 .tts）。
asset_candidates() {
  local kind="$1"
  shift
  local seen=""
  local candidate

  emit() {
    candidate="$1"
    [ -n "$candidate" ] || return 0
    case " $seen " in
      *" $candidate "*) return 0 ;;
    esac
    seen="$seen $candidate"
    printf '%s\n' "$candidate"
  }

  emit "$(asset_env_home "$kind")"
  emit "$(asset_registered_home "$kind")"
  emit "$(asset_default_root)/$kind"
  [ -n "${CHENGZI_DATA_ROOT:-}" ] && emit "$CHENGZI_DATA_ROOT/$kind"

  local dir="$PWD"
  while [ "$dir" != "/" ] && [ -n "$dir" ]; do
    emit "$dir/.data/$kind"
    dir="$(dirname "$dir")"
  done

  # 不依赖调用方 cwd：从本库所在配置根向上找 .data/<kind>。
  dir="$(assets_lib_dir)"
  while [ "$dir" != "/" ] && [ -n "$dir" ]; do
    emit "$dir/.data/$kind"
    dir="$(dirname "$dir")"
  done

  for candidate in "$@"; do
    emit "$candidate"
  done
}

# 本文件所在目录，作为与当前工作目录无关的候选根。
assets_lib_dir() {
  cd "$(dirname "${BASH_SOURCE[0]}")" && pwd
}

# 首选路径：第一个存在的目录；都不存在时返回最高优先级候选（安装落点）。
asset_home() {
  local kind="$1"
  shift
  local first=""
  local candidate

  while IFS= read -r candidate; do
    [ -n "$first" ] || first="$candidate"
    if [ -d "$candidate" ]; then
      printf '%s' "$candidate"
      return
    fi
  done < <(asset_candidates "$kind" "$@")

  printf '%s' "$first"
}

# 通用解析：按调用方给的就绪判定找第一个可用目录，并把它写入共享登记，
# 之后从任何工作目录、任何应用版本都能解析到同一份资产。
# 用法：asset_resolve <kind> [ready_fn] [extra_dir...]（ready_fn 默认「目录存在」）
asset_resolve() {
  local kind="$1"
  local ready_fn="${2:-}"
  if [ "$#" -ge 2 ]; then shift 2; else shift $#; fi
  local first=""
  local candidate

  while IFS= read -r candidate; do
    [ -n "$first" ] || first="$candidate"
    local ok=1
    if [ -n "$ready_fn" ]; then
      "$ready_fn" "$candidate" || ok=0
    else
      [ -d "$candidate" ] || ok=0
    fi
    if [ "$ok" -eq 1 ]; then
      if [ -z "$(asset_registered_home "$kind")" ]; then
        asset_register "$kind" "$candidate" || true
      fi
      printf '%s' "$candidate"
      return 0
    fi
  done < <(asset_candidates "$kind" "$@")

  printf '%s' "$first"
  return 2
}

# 从已解析的资产根里取可执行文件；不存在时返回空。
asset_exec_in() {
  local home="$1"
  local relative="$2"
  local path="$home/$relative"
  [ -x "$path" ] && printf '%s' "$path"
}

asset_cli() {
  local command="${1:-resolve}"
  [ "$#" -gt 0 ] && shift
  case "$command" in
    resolve)
      asset_resolve "$@"
      ;;
    candidates)
      asset_candidates "$@"
      ;;
    register)
      asset_register "$1" "$2"
      ;;
    path)
      asset_registry_file "$1"
      ;;
    *)
      echo "用法: assets.sh resolve|candidates|register|path <kind> [args...]" >&2
      return 1
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  asset_cli "$@"
fi
