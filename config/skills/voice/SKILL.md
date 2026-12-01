---
name: 语音播报
description: 把文字读成中文语音（本地离线 CosyVoice2，24kHz wav，不上传）。用户要求「播报」「读出来」「念一下」「语音提醒」，或定时任务需要人声、需要温柔/俏皮/严厉等语气时使用；先探测安装状态，已就绪直接合成，未就绪才提示安装。
---

# Skill: 语音播报

本地离线中文 TTS：默认 CosyVoice2-0.5B，可选 CosyVoice-300M-Instruct。无 API 费用，文本不出本机。
默认年轻女声、`gentle` 语气、1.0 倍速；用户指定语气或语速时以用户为准。

下文命令里的 `scripts/` 指本技能目录。技能加载时会给出 base directory；在配置根执行时写成 `skills/voice/scripts/`。

## 什么时候用

- 用户说「播报」「读出来」「念一下」「语音」「配音」
- 定时提醒、到点催办、语音备忘需要人声
- 需要语气或情绪：温柔、俏皮、严厉、训人、命令式
- 文本不能发给云端 TTS

不要用于：英文为主的长篇朗读（中文模型，英文只是附带能力）、实时流式对话（RTF > 1，合成比播放慢）。

## 使用流程

1. **先探测，不要假设未安装。** 毫秒级，不加载模型：

   ```bash
   scripts/say.sh --check
   ```

   - 退出码 `0` 且 `ready=true` → 直接合成，**不要提安装、下载、磁盘占用，也不要让用户再确认**。
   - 退出码 `2`（`ready=false`）→ 才说明未安装；先问用户一次是否安装，不装就用 `--fallback`，不反复劝。
   - 解析时看 `ready` / `default_profile`；`profiles` 就绪时是空格分隔字符串，未就绪时是 `[]`。

2. **确认语气与档位。** 用户没说就用默认：`gentle`、1.0 倍速、`auto` 档。需要自定义参考音色，或「克隆 + 情感」叠加时用 `full`。

3. **合成到当前会话的 `.tmp/`。** 不要写到 `/tmp`、用户主目录或其他项目：

   ```bash
   scripts/say.sh "都七点了，别忙了" --out .tmp/tts.wav

   # 指定语气、放慢，生成后立刻播放
   scripts/say.sh "都七点了，别忙了" --tone gentle --speed 0.92 --out .tmp/tts.wav --play
   ```

   成功时 stdout 输出一行 JSON：`out` / `audio_seconds` / `synth_seconds` / `load_seconds` / `rtf` / `peak_rss_gb`，可直接引用。

4. **播放。** 第 3 步加了 `--play` 就不用再播；否则用 `afplay .tmp/tts.wav`。长文本先压成 2–3 句再合成。

5. **定时场景先预生成 wav，到点只播放。** 见「到点播报」；不要到点再跑模型。

## say.sh 参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `"文本"` | 必填 | 要合成的话 |
| `--tone` | `gentle` | `neutral` `gentle` `playful` `stern` `scold` `boss` |
| `--instruct` | 无 | 自定义语气指令，覆盖 `--tone`，如 `"用不耐烦、催促的语气说"` |
| `--speed` | `1.0` | 语速倍数，`0.92` 更慢 |
| `--profile` | `auto` | `full` / `small`；`auto` 优先 `full`，没装则 `small` |
| `--voice` | `default` | 参考音色 `default` / `alt`（仅 `full`） |
| `--prompt` | 无 | 自定义参考音频路径（仅 `full`） |
| `--out` | `$TTS_HOME/out/tts.wav` | 输出 wav；建议显式写 `.tmp/...` |
| `--play` | 关 | 生成后 `afplay` |
| `--fallback` | 关 | 未就绪时降级系统 `say`（音质差），退出码 `3` |
| `--check` | — | 只探测，不合成 |

退出码：`0` 成功；`1` 参数错误；`2` 资源缺失（跑 `setup.sh`）；`3` 已降级为系统 `say`。

## 首次安装（仅在探测未就绪时）

安装前问用户一次（首次约 6.5G 磁盘、下载耗时）。需要 `uv`（`brew install uv`）。

```bash
scripts/setup.sh                    # 默认 full（CosyVoice2-0.5B）
scripts/setup.sh --profile small    # 只装 300M
scripts/setup.sh --profile both     # 两个都装
scripts/setup.sh --check            # 只体检：0 就绪 / 2 未就绪
```

幂等：已有 venv / 仓库 / 权重会跳过；下载中断可重跑续传。
资源根默认 `.data/tts`，可用 `CHENGZI_TTS_HOME` 指定，打包环境用 `CHENGZI_DATA_ROOT/tts`。
安装会跳过 TensorRT 的 `*.zip` 与 `*.estimator*.onnx`（CPU 推理用不上）：full 约省 0.5G，small 约省 3.2G。

## 档位

| 档位 | 模型 | 磁盘 | 峰值内存 | RTF | 克隆 + 情感 |
| --- | --- | --- | --- | --- | --- |
| `full`（auto 首选） | CosyVoice2-0.5B | 4.7G | 6.15G | 1.5–1.8 | ✅ 可叠加 |
| `small` | CosyVoice-300M-Instruct | 2.1G | 5.22G | 2.2–2.6 | ❌ 只能二选一 |

磁盘按新装（已跳过 TensorRT）计；旧安装若保留这些包会更大（约多 0.5G）。
`small` 省的是磁盘（约 2.6G），内存只省 0.9G，速度还慢约 40%——大头是 torch 运行时，不是权重。只在磁盘紧张时值得。
`inference_instruct2`（参考音频 + 语气指令）只在 `full` 实现，`small` 走 `inference_instruct`。要「自己的声音 + 温柔语气」必须用 `full`。

## 到点播报

```bash
scripts/remind.sh <wav> "<通知正文>" [--sound Glass] [--title "橙子🍊 提醒"] [--dialog]
```

依次做三件事：系统通知 → 提示音 → 播放 wav。`--dialog` 换成强弹窗（抢焦点，45 秒无人处理自动消失）。
配合 automation 的 `shell` action：**提前生成 wav，到点只跑 `remind.sh`**。

```bash
# 提前（例如提前 10 分钟）生成
scripts/say.sh "都七点了，别忙了，收拾收拾回家吧" --tone gentle --speed 0.92 --out .tmp/remind.wav

# 到点只播放
scripts/remind.sh .tmp/remind.wav "都七点了，该回家了"
```

## 性能与限制（实测）

| 指标 | 数值 | 含义 |
| --- | --- | --- |
| RTF | 1.5–1.8（CPU 10 线程） | 1 秒语音要算 1.5–1.8 秒 |
| 冷启动 | 40–45s（首次读盘）/ 3–5s（页缓存命中） | 到点现算一定迟到 |
| 峰值内存 | ≈ 6.15 GB | 不要常驻，用完即退 |
| 音频格式 | 24 kHz 单声道 wav | 可直接 `afplay` |

## 故障排查（改脚本前先看）

1. `inference_instruct2` 第三个参数是**参考音频文件路径**，不是 tensor；传 `torchaudio.load()` 的结果会报 `TypeError: Invalid file: tensor([...])`。
2. Python 3.12 没有 `distutils`：`matcha-tts` / `openai-whisper` 必须 `--no-build-isolation`，且 `setuptools < 81`。
3. GitHub 直连可能超时：`git submodule update` 拉 Matcha-TTS 会失败，改用 PyPI 的 `matcha-tts` 包。
4. yaml 配置会按需 import：缺 `lightning` `gdown` `pyarrow` 都会在加载阶段报错，`requirements.txt` 已列齐。
5. 模型目录不要放仓库里：约 5G 会被 git 和打包流程带上。
6. `torch` 与 `torchaudio` 必须同版本：固定 `2.4.1 + 2.4.1`；混用会报 `Symbol not found: _aoti_torch_abi_version`，低于 2.4 又会让 transformers 报 `register_fake` 缺失。
7. modelscope 的 `Authentication token does not exist` 是噪音：`wetext` 文本前端取可选资源 403 后自动降级（`no frontend is available`），不影响合成。

## 自检

```bash
scripts/say.sh --check    # 探测：ready / profiles / default_profile
scripts/bench.sh          # 磁盘、冷/热加载、RTF、峰值内存
```
