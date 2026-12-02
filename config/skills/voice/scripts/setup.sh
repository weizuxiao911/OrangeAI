#!/usr/bin/env bash
# 幂等安装：venv + 依赖 + CosyVoice 仓库 + 权重。
# 用法：scripts/setup.sh [--profile full|small|both] [--check] [--share [目录]]
#   full  = CosyVoice2-0.5B        （约 4.7G，效果最好）
#   small = CosyVoice-300M-Instruct（约 2.1G，低配机器用）
#   both  = 两个都装
#   --share [目录]  把已有 TTS 目录登记为共享位置（省略则用当前解析结果）

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"

REQ="$SCRIPT_DIR/../requirements.txt"
PY_VERSION="3.12"

PROFILE="full"
PROFILE_EXPLICIT=""
CHECK=""
SHARE=""
SHARE_PATH=""
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="$2"; PROFILE_EXPLICIT="1"; shift 2 ;;
    --check) CHECK="1"; shift ;;
    --share)
      SHARE="1"
      shift
      if [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; then SHARE_PATH="$1"; shift; fi
      ;;
    *) echo "未知参数：$1" >&2; exit 1 ;;
  esac
done

model_id_of() {
  case "$1" in
    full) echo "iic/CosyVoice2-0.5B" ;;
    small) echo "iic/CosyVoice-300M-Instruct" ;;
    *) return 1 ;;
  esac
}

model_dir_of() {
  case "$1" in
    full) echo "$TTS_HOME/pretrained_models/CosyVoice2-0.5B" ;;
    small) echo "$TTS_HOME/pretrained_models/CosyVoice-300M-Instruct" ;;
    *) return 1 ;;
  esac
}

profiles() {
  case "$PROFILE" in
    both) echo "full small" ;;
    full | small) echo "$PROFILE" ;;
    *) echo "未知 profile：${PROFILE}（full|small|both）" >&2; exit 1 ;;
  esac
}

log() { printf '[setup] %s\n' "$*"; }
fail() { printf '[setup] 失败：%s\n' "$*" >&2; exit 1; }

write_registry() {
  local target="$1"
  mkdir -p "$(dirname "$TTS_REGISTRY")"
  printf '%s\n' "$target" > "$TTS_REGISTRY"
}

if [ -n "$SHARE" ]; then
  target="${SHARE_PATH:-$TTS_HOME}"
  if tts_candidate_ready "$target"; then
    write_registry "$target"
    log "已共享 TTS：$target"
    log "登记位置：$TTS_REGISTRY"
    exit 0
  fi
  fail "不是可用的 TTS 安装：$target"
fi

model_ready() { [ -d "$(model_dir_of "$1")" ] && [ -f "$(model_dir_of "$1")/llm.pt" ]; }
repo_ready() { [ -f "$TTS_REPO/cosyvoice/cli/cosyvoice.py" ]; }
base_ready() { [ -x "$TTS_PY" ] && repo_ready; }

all_ready() {
  base_ready || return 1
  for p in $(profiles); do model_ready "$p" || return 1; done
}

if [ -n "$CHECK" ]; then
  if [ -n "$PROFILE_EXPLICIT" ]; then
    if all_ready; then
      log "已就绪：${TTS_HOME}（profile=${PROFILE}）"
      for p in $(profiles); do du -sh "$(model_dir_of "$p")" 2>/dev/null || true; done
      exit 0
    fi
    log "未就绪：${TTS_HOME}（profile=${PROFILE}，运行 scripts/setup.sh 安装）"
    exit 2
  fi
  # 未指定档位：任一份权重可用即视为就绪，避免只装 small 时误报
  READY_LIST=""
  for p in full small; do
    if model_ready "$p"; then READY_LIST="${READY_LIST} ${p}"; fi
  done
  READY_LIST="${READY_LIST# }"
  if [ -n "$READY_LIST" ]; then
    log "已就绪：${TTS_HOME}（profiles=${READY_LIST}）"
    for p in $READY_LIST; do du -sh "$(model_dir_of "$p")" 2>/dev/null || true; done
    exit 0
  fi
  log "未就绪：${TTS_HOME}（运行 scripts/setup.sh 安装）"
  exit 2
fi

command -v uv >/dev/null 2>&1 || fail "缺少 uv（brew install uv）"
mkdir -p "$TTS_HOME"

# 1) venv
if [ ! -x "$TTS_PY" ]; then
  log "创建 venv（python ${PY_VERSION}）"
  uv venv "$TTS_VENV" --python "$PY_VERSION"
else
  log "复用已有 venv"
fi

export VIRTUAL_ENV="$TTS_VENV"

# 2) 基础大件
log "安装 torch / torchaudio / numpy"
uv pip install "torch==2.4.1" "torchaudio==2.4.1" "numpy==1.26.4"

# 3) 旧式构建工具链（顺序敏感：setuptools 必须 <81）
log "安装构建工具链"
uv pip install "setuptools<81" wheel Cython

log "安装 matcha-tts / openai-whisper（需 --no-build-isolation）"
uv pip install --no-build-isolation "openai-whisper==20231117" "matcha-tts==0.0.7.2"

# 4) 其余依赖
log "安装其余依赖"
grep -vE '^(torch|torchaudio|numpy|openai-whisper|matcha-tts|#)' "$REQ" > "$TTS_HOME/.req-rest.txt"
uv pip install -r "$TTS_HOME/.req-rest.txt"

# 5) 源码仓库（子模块 Matcha-TTS 走 PyPI，跳过）
if ! repo_ready; then
  log "克隆 CosyVoice 仓库"
  git clone --depth 1 https://github.com/FunAudioLLM/CosyVoice.git "$TTS_REPO" \
    || fail "克隆失败（GitHub 不通时请重试或配置代理）"
else
  log "复用已有仓库"
fi

# 6) 权重
for p in $(profiles); do
  dir="$(model_dir_of "$p")"
  if model_ready "$p"; then
    log "复用已有权重：$p"
    continue
  fi
  log "下载权重 $(model_id_of "$p") -> ${dir}（可重复运行续传）"
  "$TTS_PY" - "$dir" "$(model_id_of "$p")" <<'PY'
import sys
from modelscope import snapshot_download
local_dir, model_id = sys.argv[1], sys.argv[2]
print("DONE", snapshot_download(
    model_id,
    local_dir=local_dir,
    # CPU 推理用不上 TensorRT：跳过引擎压缩包与 estimator onnx
    ignore_file_pattern=["*.zip", "*.estimator*.onnx"],
))
PY
done

all_ready || fail "安装完成但自检未通过，检查 $TTS_HOME"
write_registry "$TTS_HOME"
log "完成：${TTS_HOME}（profile=${PROFILE}）"
log "共享登记：$TTS_REGISTRY"
du -sh "$TTS_HOME" 2>/dev/null || true
