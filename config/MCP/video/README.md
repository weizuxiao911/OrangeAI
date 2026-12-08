# video · 本地视频生成连接器

把 **Wan2.1-T2V-1.3B**（1.3B 参数）通过 Apple MLX 跑在端侧，给橙子AI 提供「文生视频」工具。
和 `MCP/image` 同一套路：零依赖 Bun 薄壳 + 外部 CLI + 权重缓存钉死，不维护探测/安装逻辑。

## 为什么是 1.3B

本地可跑的视频模型光谱（详见调研报告 `端侧小模型视频生成调研.md`）：

| 档位 | 代表 | 本机（M5/32GB） |
|---|---|---|
| 0.5–0.6B | SnapGen-V、URSA-0.6B | URSA 无 MLX 版、SnapGen-V 未开源 → 跑不了 |
| **1.3B** | **Wan2.1-T2V-1.3B** | **✅ 本连接器选的档位**：bf16 约 14GB（含 T5），余量充足 |
| 5B+ | Wan2.2-5B、MobileWan | 约 22GB+，需 GGUF 量化，单条几十分钟 → 不适合交互 |

## 依赖

| 组件 | 安装方式 | 落点 |
|---|---|---|
| `mlx-video` | `uv tool install --force git+https://github.com/Blaizzy/mlx-video.git` | `<appdata>/.local/bin/mlx_video.wan_2.generate` |
| `torch`（仅转换用） | `uv pip install --python <tool venv>/bin/python torch huggingface_hub` | uv tool 的 venv 内 |
| 原始权重 | `video_setup` 自动下（约 14GB） | `<appdata>/.cache/chengzi-video/raw/` |
| MLX 权重 | `video_setup` 自动转 | `<appdata>/.cache/chengzi-video/wan21-t2v-1.3b-mlx/` |

> ⚠️ `uv tool install --force` 会重建 venv，torch 会被清掉；重装后需再补一次 torch 才能跑 `video_setup` 的转换步骤。

## 网络约定

本机 **HuggingFace 直连被重置**（`Recv failure: Connection reset`），所以 server 内统一：
- `HF_ENDPOINT=https://hf-mirror.com`
- `HF_HUB_DISABLE_XET=1`（xet 大文件走代理会卡在 CLOSE_WAIT）

## 实测性能（MacBook Pro M5 / 32GB / macOS 26.6）

| 规格 | 步数 | 总耗时 | 拆解 | 说明 |
|---|---|---|---|---|
| 832×480 / 17 帧 | 10 | **466s** | T5 编码 152s + 去噪 196s + VAE 解码 115s | 首次跑（模型冷读盘），tiling auto |
| 832×480 / 33 帧 | 20 | **459s** | T5 编码 25s + 去噪 335s（16.7s/步）+ VAE 98s | 暖缓存，必须 `--tiling aggressive` |
| 320×192 / 9 帧 | 4 | **127s** | — | 暖缓存；画质明显糊，只适合冒烟 |

结论：
- **T5 编码 152s 是一次性冷启动代价**（读 11GB 权重），暖缓存后只要 25s。
- 去噪 ~16.7–19.6s/步（832×480），VAE 解码也是大头（90–115s）。
- **33 帧及以上必须用 `--tiling aggressive`**：默认 `auto`（spatial 512px）在 32GB 机器上解码阶段必爆内存并中断。连接器已按帧数自动切换（>24 帧 → aggressive）。
- 输出固定 **16fps**；请求 33 帧实际出 36 帧（latent 9 帧 → temporal 上采样 4×）。
- **4 步出片会糊**，实用档位 ≥10 步，正式出片建议 20–30 步。
- 想要更快：降分辨率最有效（token 数 ~ 面积），其次砍帧数。

## 工具

| 工具 | 作用 |
|---|---|
| `video_status` | 毫秒级探测：硬件 / CLI / 转换环境 / 权重 / 内存余量判断 |
| `video_setup` | 首次准备权重：下载 + 转 MLX，10–30 分钟，只需一次 |
| `video_generate` | 文生视频，返回 mp4 绝对路径 |

生成物固定落在**会话工作区** `generated-videos/`（硬规则，不写系统临时目录）。

## CLI 事实（踩过的坑）

- `--num-frames` 必须 `4n+1`（如 17 / 33 / 49 / 81）。
- **没有 `--fps` 参数**：速率由模型 config 决定（24fps）。要别的帧率，server 会在生成后调 `ffmpeg -r` 重定时。
- `mlx_video.wan_2.convert` **只有模块入口，没有 console script**，必须用 uv tool venv 的 python 跑 `-m`。
- 显存/内存吃紧时加 `--tiling`（VAE 解码分块）；M5 32GB 默认 `auto` 够用。

## 验证方式

```bash
# 1) 协议层
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | bun server.mjs

# 2) 端到端（真实出片）
#    在会话里调 video_generate，检查 generated-videos/*.mp4 可播放
```
