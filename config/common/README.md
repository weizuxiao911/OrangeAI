# 共享资产解析层

`common/` 放的是**跨技能复用的公共能力**，不属于任何单个技能。技能只声明「我要哪种资产」，不写死路径、解释器或模型目录。

## 解决什么

以前 TTS 的定位逻辑写在 `skills/voice/scripts/env.sh` 里，只有语音播报技能会调用。视频制作技能直接写死 `~/Library/Application Support/橙子AI/tts` 并用系统 `python3`，于是明明装了 CosyVoice2 却报「未安装」。这类问题以后会在 ASR、ffmpeg、模型权重、脚本工具上重复出现，所以统一收口到这里。

## 约定

资产用 `kind` 标识，例如 `tts`、`asr`、`ffmpeg`。解析优先级：

1. `CHENGZI_<KIND>_HOME`（如 `CHENGZI_TTS_HOME`）
2. 共享登记 `$CHENGZI_ASSETS_REGISTRY` 或 `~/.config/橙子AI/assets/<kind>`，内容为资产根目录绝对路径
3. `$CHENGZI_ASSETS_HOME/<kind>` 或应用数据根 `/assets/<kind>`
4. `$CHENGZI_DATA_ROOT/<kind>`
5. 当前目录向上、以及本配置根向上的 `.data/<kind>`
6. 调用方传入的额外候选

解析到可用目录后会写入共享登记，之后从任何工作目录、任何应用版本都复用同一份，不再依赖「在某个目录下运行」。

这一层只负责**路径**，不替调用方判断资产是否完整；就绪判定由调用方传入，方便不同 kind 自定义。

## Shell 用法

```bash
. "$CONFIG_ROOT/common/assets.sh"

tts_ready() { [ -x "$1/venv/bin/python" ] && [ -d "$1/pretrained_models" ]; }
TTS_HOME="$(asset_resolve tts tts_ready)"
TTS_PY="$(asset_exec_in "$TTS_HOME" venv/bin/python)"
```

命令行：`bash common/assets.sh resolve <kind>`、`candidates`、`register`、`path`。

## Python 用法

```python
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "common"))
from assets import home as asset_home

def tts_ready(path: Path) -> bool:
    python = path / "venv/bin/python"
    return python.is_file() and os.access(python, os.X_OK) and (path / "pretrained_models").is_dir()

ROOT = os.environ.get("TTS_HOME") or asset_home("tts", ready=tts_ready)
```

命令行：`python3 common/assets.py resolve <kind>`、`candidates`、`path`。

## 新增一种公共能力

1. 在 `config/common/` 增加解析逻辑（通常只需复用 `assets.sh` / `assets.py`，不必新写）。
2. 安装器用 `asset_register <kind> <dir>` 或 `assets.py register` 写共享登记。
3. 使用方通过 `asset_resolve` / `asset_home` 取路径，不自己猜目录。
4. 启动同步 `sync_builtin_config` 已把整个 `common/` 同步到用户配置，所有技能拿到同一份。
