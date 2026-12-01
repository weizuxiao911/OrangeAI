---
name: 语音播报
description: 把文字读成中文语音，支持温柔、俏皮等语气；本地运行，内容不上传。首次使用需下载约 5.3G 语音模型。
---

# 语音播报（本地 CosyVoice2）

离线运行，无 API 费用。默认女性温柔音色、语速 1.0；用户指定时以用户为准。中文自然度明显好于 macOS 自带 `say`（后者是"外星人腔"）。
支持用一句中文描述控制语气，例如"用温柔、轻声细语的语气说"。

## 什么时候用

- 需要**人声播报**：定时提醒、下班催办、语音备忘
- 需要**语气/情绪**：温柔、调侃、严厉、命令式
- 需要**离线**：不能把文本发给云端 TTS

不要用于：英文为主的长篇朗读（中文模型，英文只是附带能力）、实时流式对话（RTF > 1）。

## 关键约束（实测数据，务必看）

| 指标 | 数值 | 结论 |
| --- | --- | --- |
| 合成速度 | RTF 1.5–1.8（CPU 10 线程） | **1 秒语音要算 1.5–1.8 秒** |
| 冷启动加载 | 40–45s（首次读盘）/ 3–5s（文件已在缓存） | 到点现算一定迟到 |
| 峰值内存 | ≈ 6.15 GB | 不要常驻，用完即退 |
| 磁盘 | 模型 5.3G + venv 1.2G | 不进仓库、不进安装包 |
| 音频格式 | 24kHz 单声道 wav | 可直接 `afplay` |

**因此：定时场景必须"提前生成 wav、到点只播放"**，不要到点再跑模型。

## 档位（默认 full）

| 档位 | 模型 | 磁盘 | 峰值内存 | RTF | 克隆+情感 |
| --- | --- | --- | --- | --- | --- |
| `full`（默认） | CosyVoice2-0.5B | 5.3G | 6.15G | 1.5–1.8 | ✅ 可叠加 |
| `small` | CosyVoice-300M-Instruct | 2.4G | 5.22G | 2.2–2.6 | ❌ 只能二选一 |

实测结论：**`small` 省的是磁盘（3G），内存只省 0.9G，速度反而慢 40%**——内存大头是 torch 运行时而不是权重。
所以 16G 机器换 `small` 并不能把 5–6G 降到 2G，只在磁盘紧张时值得。

能力差异来自接口：`inference_instruct2`（参考音频 + 语气指令）只在 CosyVoice2 分支实现，
`inference_instruct` 断言 `class == CosyVoice`。要"自己的声音 + 温柔语气"，只能用 `full`。

## 首次安装

```bash
scripts/setup.sh                      # 默认装 full
scripts/setup.sh --profile small      # 只装 300M
scripts/setup.sh --profile both       # 两个都装
scripts/setup.sh --check              # 只体检
```

幂等：已存在的 venv / 仓库 / 权重会跳过。资源根默认 `.data/tts`（仓库内），
可用 `CHENGZI_TTS_HOME` 指定，打包环境用 `CHENGZI_DATA_ROOT/tts`。

下载时会跳过 TensorRT 的 `*.zip` 与 `*.estimator*.onnx`（CPU 推理用不上），
否则体积会翻一倍多。网络差时可能中断，重新运行会续传。

## 生成语音

```bash
# 最简：默认 full 档、中性语气，输出到 $TTS_HOME/out/tts.wav
scripts/say.sh "都七点了，别忙了" --out out/tts.wav

# 临时切到 300M 档
scripts/say.sh "都七点了，别忙了" --profile small --out out/tts.wav

# 指定语气并按 0.92 倍速放慢
scripts/say.sh "都七点了，别忙了" --tone gentle --speed 0.92 --out out/tts.wav --play

# 完全自定义指令（覆盖 --tone）
scripts/say.sh "再不走我关灯了" --instruct "用不耐烦、催促的语气说" --out out/tts.wav
```

可用 `--tone`：`neutral` `gentle` `playful` `stern` `scold` `boss`。
`--play` 生成后立刻播放。成功时 stdout 输出一行 JSON：

```json
{"out": ".../tts.wav", "audio_seconds": 2.3, "synth_seconds": 5.2, "load_seconds": 3.0, "rtf": 2.26, "peak_rss_gb": 6.1, "tone": "gentle", "speed": 0.92}
```

## 到点播报

```bash
scripts/remind.sh <wav 路径> "<通知正文>"
```

依次做三件事：系统通知（Glass 音效）→ 提示音 → 播放 wav。
配合 automation 的 `shell` action 使用（**先预生成 wav**）：

```bash
sed -n '1,40p' scripts/remind.sh   # 看实现
```

## 其他命令

```bash
scripts/bench.sh     # 自检：加载耗时、RTF、峰值内存、磁盘占用
scripts/setup.sh --check   # 只检查是否就绪
```

退出码：`0` 成功；`2` 资源缺失（跑 setup.sh）；`3` 降级为系统 `say`。

## 踩过的坑（改脚本前先看）

1. **`inference_instruct2` 第三个参数是文件路径**，不是 tensor。传 `torchaudio.load()` 的结果会报
   `TypeError: Invalid file: tensor([...])`。
2. **Python 3.12 没有 distutils**：`matcha-tts`、`openai-whisper` 的旧式构建必须
   `--no-build-isolation`，且 `setuptools` 要 `<81`（81+ 移除了 pkg_resources）。
3. **GitHub 直连可能超时**：`git submodule update` 拉 Matcha-TTS 会失败，改用 PyPI 的 `matcha-tts` 包。
4. **yaml 配置会按需 import 大量模块**：缺 `lightning` `gdown` `pyarrow` 都会在加载阶段报错，
   `requirements.txt` 已全部列齐。
5. **模型目录别放仓库里**：5.3G 会被 git 和打包流程带上。
6. **`torch` 与 `torchaudio` 必须同版本**：混用（如 torch 2.3.1 + torchaudio 2.11.1）会报
   `Symbol not found: _aoti_torch_abi_version`；而 torch < 2.4 又会让 transformers 报
   `torch.library has no attribute register_fake`。固定 **2.4.1 + 2.4.1** 这一组。
7. **modelscope 的 "Authentication token does not exist" 是噪音**：`wetext` 文本前端会尝试
   从云端取可选资源，未登录即 403，随后自动降级（`no frontend is available`），不影响合成。
