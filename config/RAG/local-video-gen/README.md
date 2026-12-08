# 端侧视频生成 · 领域知识

面向「在本机/手机上跑视频生成小模型」的问题，沉淀调研结论、硬件边界与连接器落点。

## 1. 参数量光谱（2026-12）

| 档位 | 代表模型 | 机构 | 端侧表现 | 开源 |
|---|---|---|---|---|
| **0.5–0.6B** | **SnapGen-V** 0.6B | Snap | iPhone 16 PM 上 **4.12s 出 5 秒视频**，VBench 81.14 | ❌ 仅论文（CVPR 2025） |
| 0.5–0.6B | **URSA-0.6B** | BAAI | 49 帧 512×320，T2V/I2V/V2V 统一 | ✅ Apache-2.0 |
| 0.7–0.9B | **AMD Hummingbird** | AMD | 4 步 1.87s（MI250），可跑笔电 Ryzen AI | ✅ RAIL-MS（有商用限制） |
| 1.3B | **Wan2.1-T2V-1.3B** | 阿里 | 480P，MLX 原生可跑 | ✅ Apache-2.0 |
| 1.9B | LTX-Video 0.9.x | Lightricks | 消费级 8GB 显存 | ✅ 注意：宣传 0.9B，**实际 1.9B** |
| 5B | Wan2.2-TI2V-5B / MobileWan | 阿里 / 高通 | 骁龙 8 Gen 6 W8A16：20s 出 5s 480×832，VBench 83.79 | ✅ |
| 4.9B 全链路 | Neodragon | 高通 | 骁龙 8 Gen 4 NPU 6.7s E2E，峰值 3.5GB | ✅ |

**行业共识**：MobileWan 论文明确写「移动端视频 DiT 的现实区间是 0.4–1.8B」。真正跑得动的旗舰路线不是「做小模型」，而是「把 5B 大模型蒸馏+剪枝+循环化塞进手机」。

## 2. 本机（MacBook Pro M5 / 32GB / macOS 26）实测边界

| 模型 | 权重+编码器 | 结论 |
|---|---|---|
| URSA-0.6B | ≈3GB | 理论可跑，但无 MLX 版，PyTorch MPS + `diffnext` 兼容性未验证 |
| **Wan2.1-T2V-1.3B** | **14GB（DiT 2.6G + T5 11G + VAE 0.5G）** | **✅ 已跑通，见第 3 节** |
| LTX-Video 1.9B + T5-XXL | ≈13.4GB | 勉强，T5 是负担，需 GGUF 量化 |
| Wan2.2-5B / MobileWan | 22GB+ | ❌ 32GB 会爆，只能 GGUF Q4，单条几十分钟 |
| Neodragon / S2DiT / SnapGen-V / MOVD | — | ❌ 权重未公开或 iOS CoreML 专用 |

关键：**参数量 ≠ 显存**。文本编码器常比视频主干还大（Wan2.2 用 T5-XXL 4.76B，Neodragon 专门蒸馏成 0.2B 的 DT5）。选型必须把 text encoder + VAE 一起算。

其他坑：
- 真正的瓶颈是**注意力内存**（视频 token 数 = 图像上百倍），不是 FLOPs。
- VAE 解码常比主干还慢（Neodragon 专门换了轻量解码器）。
- W8A16 是手机 NPU 甜点；W4 在视频 DiT 上普遍掉动态。

## 3. 本机落点：`MCP/video` 连接器

- 后端：`mlx-video`（MIT）+ Wan2.1-T2V-1.3B，Apple MLX 原生。
- 命令：`<appdata>/.local/bin/mlx_video.wan_2.generate`
- 权重：`<appdata>/.cache/chengzi-video/wan21-t2v-1.3b-mlx/`（14GB，转换后）
- 原始权重：`<appdata>/.cache/chengzi-video/raw/wan21-t2v-1.3b/`（16GB，转换完可删）
- 工具：`video_status` / `video_setup` / `video_generate`

### 实测性能（M5 / 32GB，2026-12）

| 规格 | 步数 | 总耗时 | 拆解 |
|---|---|---|---|
| 832×480 / 17 帧 | 10 | **466s** | T5 编码 152s + 去噪 196s（19.6s/步）+ VAE 115s（冷启动） |
| 832×480 / 33 帧 | 20 | **459s** | T5 25s + 去噪 335s（16.7s/步）+ VAE 98s（须 aggressive 分块） |
| 320×192 / 9 帧 | 4 | **127s** | 暖缓存冒烟，画质糊 |

- T5 编码 152s 是冷启动一次性代价（读 11GB 权重），暖缓存后 25s。
- **>24 帧必须 `--tiling aggressive`**：默认 auto（spatial 512px）在 32GB 上 VAE 解码必爆内存。
- 输出固定 16fps；33 帧请求实出 36 帧。
- **4 步会糊**，实用 ≥10 步，正式 20–30 步。
- 提速优先级：降分辨率 > 砍帧数 > 砍步数。

### CLI 事实（易踩）
1. `--num-frames` 必须 `4n+1`（17/33/49/81）。
2. **没有 `--fps`**，速率由 config 决定（16fps）；要别的帧率得生成后 ffmpeg 重定时。
3. `mlx_video.wan_2.convert` **没有 console script**，只能用 tool venv 的 python 跑 `-m`。
4. `uv tool install --force` 会重建 venv，torch 需重装（转换才用得到）。
5. **>24 帧必须 `--tiling aggressive`**：默认 auto 在 32GB 机器上 VAE 解码阶段必爆内存。连接器已自动兜底。

### 网络约定
本机 HuggingFace 直连被重置（`Connection reset by peer`），必须：
- `HF_ENDPOINT=https://hf-mirror.com`
- `HF_HUB_DISABLE_XET=1`（xet 走代理会卡 CLOSE_WAIT）

## 4. 参考

- MobileWan：https://arxiv.org/abs/2607.06173
- SnapGen-V：https://arxiv.org/abs/2412.10494
- URSA：https://github.com/baaivision/URSA
- Hummingbird：https://github.com/AMD-AGI/Hummingbird
- Neodragon：https://arxiv.org/abs/2511.06055
- mlx-video：https://github.com/Blaizzy/mlx-video
