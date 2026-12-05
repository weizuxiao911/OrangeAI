# 工作台 ASR / TTS 集成调研

> 目标：让橙子 AI 工作台具备「说话输入」和「朗读回复」两项语音能力，默认本地离线、隐私不出机器。
> 调研对象：[sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/)（Next-gen Kaldi，Apache-2.0），含 TTS 预训练模型清单 <https://k2-fsa.github.io/sherpa/onnx/tts/all/index.html>。
> 结论基于本仓库现有架构 + 本机实测（Bun 1.4.5 / macOS arm64 / sherpa-onnx-node 2.0.3），复现脚本见 `.tmp/speech-spike/`（临时产物，不入库）。

## 1. 结论摘要

**推荐：ASR 用服务端 sherpa-onnx 本地推理，TTS 优先用 macOS 系统 `say`；浏览器只负责采集、插入文字和播放，全部走 HTTP 原子接口。**

- ASR：`sherpa-onnx-node` + SenseVoiceSmall int8（228MB），跑在 Bun 的 worker 里；7.45s 语音解码 77ms，RTF 0.01，自带标点/ITN，中英混说可用。
- TTS：默认调用系统 `say`，0MB 模型、无额外常驻内存，11 个中文音色、中英混读比开源模型好，每句约 0.5s；sherpa-onnx 的 Kokoro/MeloTTS 作为跨平台备选（140–163MB）。
- 不引入 WebSocket，不新增监听端口，不改 200 个官方 operation；仅新增 `/api/speech/*` 原子接口 + `sherpa-onnx-node` 依赖（安装包 +35MB）。
- 内存：只装 ASR 约 850MB RSS；再叠加开源 TTS 约 1.2GB；用系统 `say` 则不增加。
- 三个实测踩到的坑：`generateAsync` 在 Bun 下 SIGSEGV；`worker.terminate()` SIGABRT；MeloTTS 的 int8 权重在 release 里是 133 字节的 LFS 指针文件。
- 额外发现：sherpa-onnx 2.0 移除了 espeak，Kokoro/Melo 只认自带 lexicon，`onnx`、`npm`、`typecheck` 这类术语会被整词跳过；`say` 会尝试读出来，这是把它设为默认 TTS 的主要原因。

**一句话取舍**：这条路线能力、延迟、隐私都达标；真正要拍板的是「是否接受新增 speech 接口与原生依赖」「TTS 走系统 `say` 还是自带模型」「进程隔离级别」。

> 本地资产落点：ASR/TTS 模型统一走 `config/common/assets.sh` 的 kind 注册（`asr` / `tts`），共享登记在 `~/.config/橙子AI/assets/<kind>`；不要为单个模型写死数据目录。

## 2. 场景拆解

| 场景 | 交互 | 关键指标 |
| --- | --- | --- |
| 语音输入（主场景） | 点麦克风开始，停顿自动结束或再点结束，文字落入输入框 | 16k 单声道；10s 语音 ≤ 300ms 出字；中英混说 |
| 朗读回复（主场景） | 每条回复一个喇叭按钮；可选「自动朗读」 | 单句首音 ≤ 1s；可打断；跳过代码块 |
| 长文朗读 | 整段/整篇按句排队播放 | 边生成边读（跟随流式消息） |
| 语音指令（后续） | 「新建会话」「运行测试」 | 关键词唤醒，暂不做 |
| 会议/录音转写（后续） | 上传音视频文件转写 | 需 ffmpeg 解码，暂不做 |

## 3. 候选方案对比

| 方案 | 延迟/质量 | 体积 | 与现有约束 | 结论 |
| --- | --- | --- | --- | --- |
| **A. 服务端 sherpa-onnx-node（ASR）** | 原生线程，RTF 0.01 | 依赖 +35MB，模型 228MB | 遵守单进程/单监听/HTTP+SSE；需新增 `/api/speech/*` 原子接口 | 采用 |
| **B. 系统 `say` 命令行（TTS）** | 每句约 0.5s，中英混读、11 个中文音色 | 0MB / 0 内存 | 服务端 `spawn` 系统命令，不新增 IPC；仅 macOS | 默认采用 |
| C. 服务端 sherpa TTS（Kokoro/Melo） | RTF 0.17，音色固定 | 140–163MB，+370MB 内存 | 同上，可离线跨平台 | 跨平台备选 |
| D. 浏览器 WASM（`sherpa-onnx` npm） | 单线程，RTF 约 0.5–1.5 | 模型走浏览器缓存，每台设备各下一份 | 无原生依赖，但模型分发、内存、Safari 兼容都要另做 | 备选（P4） |
| E. macOS Speech.framework（Tauri IPC） | 最低延迟 | 0MB | 需新增 IPC，触犯既有边界；浏览器打开的工作台拿不到 | 不采用 |
| F. 云 API（OpenAI/火山/阿里） | 流式质量最好 | 0MB | 需密钥、联网、按量计费；与本地隐私定位冲突 | 作为可选 provider（P4） |

为什么不是 D：工作台以系统浏览器打开（`open http://127.0.0.1:34096/`），WASM 方案要把 200MB+ 模型塞进每个浏览器缓存，且 WASM 版没有多线程（官方明示），首句延迟和长文朗读都吃亏。服务端跑一次，所有窗口共享。
为什么不是 E：`say` 已经能在服务端拿到系统音色，不需要 Tauri 参与；Speech.framework 只对「原生窗口」有优势，而工作台是浏览器页面。

## 4. 本机实测（spike 结果）

环境：macOS arm64，Bun 1.4.5，`sherpa-onnx-node@2.0.3`（自带 `sherpa-onnx-darwin-arm64` 预编译：`sherpa-onnx.node` 0.9MB + `libonnxruntime.dylib` 29MB + `libsherpa-onnx-c-api.dylib` 5MB）。

### 4.1 开源 TTS 备选（VITS MeloTTS zh_en，fp32 163MB，44.1kHz）

| 文本 | 音频时长 | 生成耗时 | RTF |
| --- | --- | --- | --- |
| 1 句短句 | 1.78s | 293ms | 0.165 |
| 2 句 | 3.45s | 571ms | 0.166 |
| 3 句（长句） | 3.91s | 686ms | 0.175 |
| 7.45s 整段 | 7.45s | 1221ms | 0.164 |

- 模型加载 753–805ms（一次性）。
- 在 `worker_threads` 里连续 10 次生成无崩溃，主线程 10ms 定时器无可测阻塞。
- 子进程方案同样可用：`Bun.spawn` + stdin/stdout 一行一请求，3 次往返 551–581ms（其中生成 550ms，**IPC 开销约 2–6ms**），`SIGKILL` 子进程后主进程存活。
- 结论：按句合成完全够「边出字边朗读」，不需要真正的流式 TTS；IPC 成本可忽略。

### 4.2 ASR（SenseVoiceSmall int8 228MB，zh/en/ja/ko/yue）

- 模型加载 368ms；7.45s 中文+英文语音解码 77ms，**RTF 0.010**。
- 只加载 ASR 时 RSS ≈ 835MB（int8 权重 228MB + onnxruntime + 线程池），解码后 849MB。
- 自带标点、数字规范化（ITN），返回 `lang / emotion / event` 标签。
- 实测对 TTS 合成语音的转写："橙子现在可以说话了，这是一段中文和english混合的语音合成测试。我来观察首报延迟和实时率。"（少量同音错字，属正常范围）
- 支持 44.1kHz 输入，内部自动重采样到 16k，前端不必强制降采样（但建议仍降到 16k 省带宽）。

### 4.3 macOS 系统 `say`（TTS 默认方案）

- 系统自带 11 个中文音色（Eddy/Flo/Grandma/Grandpa/Meijia/Reed/Rocko/Sandy/Shelley/Sinji/Tingting，含 zh_CN/zh_TW/zh_HK 变体）+ 英文 Samantha 等。
- `say -v Tingting -o out.wav --file-format=WAVE --data-format=LEI16@22050 "…"`：0.5s（1 句短句）→ 0.65s（7s 长句），**固定开销约 0.5s**，与文本长度几乎无关。
- 中英混读：`npm run typecheck`、`Bun`、`worker` 都能读出来（ASR 回读 "NPM run type check"）；`sherpa-onnx` 这类生造词会读歪（回读 "shirps"），需要术语替换表。
- 不占常驻内存；每次合成一个短命进程（约 50MB 瞬时）。
- `say -o -`（写 stdout）在本机返回 0 字节，必须落临时 WAV 文件再读；路径放 `<dataRoot>/speech/cache/`。
- 音色随 macOS 版本和用户安装情况变化（可选「增强/高级」音色），必须运行时用 `say -v '?'` 枚举，找不到 Tingting 时回退到任一 zh_CN 音色或英文音色。
- 仅 macOS 可用；服务端做 provider 抽象，Linux/Windows 自动回退到 sherpa TTS。

### 4.4 稳定性与陷阱（重要）

| 现象 | 证据 | 规避方式 |
| --- | --- | --- |
| `tts.generateAsync()` 直接 SIGSEGV | Bun 崩溃报告 `panic: Segmentation fault` | 只用同步 `generate()`，且放在 worker 里跑 |
| `worker.terminate()` 触发 `A C++ exception` → 进程 SIGABRT | worker 测试退出时崩溃 | 不调用 `terminate()`；退出走 `process.exit()`，或改用子进程隔离 |
| `vits-melo-tts-zh_en/model.int8.onnx` 仅 133 字节 | 内容是 `version https://git-lfs...` 指针 | 下载后校验大小 + ONNX 头，绝不只看 HTTP 200 |
| ASR + 开源 TTS 同时加载 RSS ≈ 1.08GB，合成后 1.22GB | `process.memoryUsage()` | 懒加载；文档标注内存；后续可做空闲卸载 |
| sherpa-onnx 2.0 移除 espeak：Kokoro 把 `onnx / npm / typecheck` 整词跳过 | 日志 `OOV word skipped`，回读 "请把设备集成到 bnda work 里，然后跑 run" | 默认 TTS 用系统 `say`；自带模型需配术语表或外部 G2P |
| fanchen-C 英文整词丢弃 | 混合句回读 "请把集成道的里然后跑。"；纯英文 "Here is a test." 只生成 0.14s 近似静音 | 中文专用模型不接英文文本；或先做术语替换 |
| fanchen-C 无 LICENSE 文件 | 模型目录只有权重/词典/脚本 | 来源与授权不清，不随产品分发 |
| `say` 有 0.5s 固定开销 | 短句 0.51s / 7s 长句 0.65s | 按句预取 2 句，播放当前句时合成下一句 |

## 5. 模型选型

### ASR

| 模型 | 体积 | 语言 | 特点 |
| --- | --- | --- | --- |
| **SenseVoiceSmall int8（推荐）** | 228MB | 中英日韩粤 | RTF 0.01，自带标点/ITN/情感，离线批处理最优 |
| streaming-zipformer-zh-14M | 70.6MB（tar） | 中文 | 流式识别，精度一般，适合「边说边出字」 |
| streaming-zipformer-bilingual-zh-en | 487MB（tar，mobile 330MB） | 中英 | 流式 + 中英混说，体积大 |
| paraformer-zh | 950MB（tar） | 中文 | 精度高，体积不适合内置 |
| whisper-tiny | 110MB（tar） | 多语 | 中文一般，多语兜底 |
| Silero VAD | 0.6–2.2MB | - | 断句/去静音，建议一起装 |

### TTS

| 方案 | 体积 | 语言/音色 | 备注 |
| --- | --- | --- | --- |
| **macOS `say`（默认）** | 0MB | 中英多语，11 个中文音色 | 0 常驻内存，0.5s/句，中英混读最好，仅 macOS |
| Kokoro multi-lang v1.1 int8 | 140MB（tar，展开约 208MB） | 中英多语，103 音色 | 2.0 起无 espeak，lexicon 外的英文词整词跳过 |
| VITS MeloTTS zh_en | 163MB | 中英，单女声 | 中文自然，英文仅 lexicon 内词可读；int8 权重损坏 |
| matcha-icefall-zh-baker | 72MB | 中文 | 体积小，需 vocoder/词典，英文弱 |
| VITS zh-hf-fanchen-C | 116MB | 中文，187 音色 | 16kHz，音质一般；实测英文整词丢弃，无 LICENSE 文件 |
| ZipVoice distill int8 zh-en | 104MB | 中英 | 零样本音色克隆，需参考音频，暂不适合默认 |
| Kokoro multi-lang v1.0 fp32 | 334MB | 中英多语 | 音质更好，体积翻倍 |

**建议默认组合**：
- **默认（推荐）**：SenseVoiceSmall int8 + 系统 `say` + Silero VAD ≈ **230MB 下载，850MB 常驻**。
- 跨平台/离线兜底：SenseVoiceSmall int8 + Kokoro v1.1 int8 ≈ **370MB 下载，1.2GB 常驻**（术语表需另行维护）。
- 轻量兜底：zipformer-zh-14M + matcha-zh-baker ≈ **145MB 下载**，精度明显下降，仅适合弱网/低配。

> 为什么 TTS 不默认用开源模型：工作台回复里满是 `sherpa-onnx`、`npm`、`typecheck` 这类词，sherpa-onnx 2.0 的 lexicon 方案会直接跳过 OOV 词，读出来是残句；系统 `say` 至少会尝试拼读。TTS 是「听起来别扭就没人开」的功能，优先级高于「全平台一致」。

### 音色与情感（能力边界）

**音色：支持，选择足够。**

| 层 | 可选音色 | 说明 |
| --- | --- | --- |
| 系统 `say` | 11 个中文音色（19 个地区变体） | Tingting（zh_CN 女声）、Meijia（zh_TW）、Sinji（zh_HK）+ Eddy/Flo/Rocko/Sandy/Shelley/Grandma/Grandpa/Reed 等角色音色；英文 Samantha 等 |
| Kokoro v1.1 | 103 音色 | 中英多语，音色随模型固定 |
| VITS fanchen-C | 187 音色 | 中文，16kHz |
| MeloTTS zh_en | 1 音色 | 中文女声 |
| ZipVoice | 零样本克隆 | 用参考音频克隆音色，需额外模型与参考文本，质量有限 |

语速/音高：`say` 用 `-r`（词/分钟）和 `[[rate]]`、`[[pbas]]`、`[[volm]]`、`[[slnc]]` 内嵌命令；sherpa TTS 用 `speed`、`sid`。实测 `[[rate 190]]` 比默认缩短约 7%，命令本身不会被读出来（ASR 回读只剩正文）。

**情感：只能「识别」，不能「合成」。**

- ASR：SenseVoice 返回 8 类情感标签（`NEUTRAL / HAPPY / SAD / ANGRY / FEARFUL / DISGUSTED / SURPRISED / EMO_UNKNOWN`）+ 音频事件（`Speech / BGM / Laughter / Applause / Cry` 等）。
- TTS：`say` 没有情感参数，只能用音高/语速/音量做近似；实测把「我现在有点生气」加上 `[[pbas 65]]` 朗读，SenseVoice 仍判为 `NEUTRAL`——韵律调节不等于情感建模。
- sherpa 模型库没有中文情感 TTS；全库只有一个德语 `vits-piper-de_DE-thorsten_emotional`（76MB）。
- 真正的情感合成需要专门模型（CosyVoice2、EmotiVoice、IndexTTS、Fish Speech 等）或云 TTS 的 emotion/style 参数，体积与运行时都上一个量级，归入 P4。

**产品化建议**：P2 做「音色选择 + 语速」；情感先做「识别后映射」——用 SenseVoice 的 emotion 选择音色/语速，或在消息上显示心情标签、把情绪作为上下文交给模型；真正的「带情绪朗读」等 P4 接云 TTS 或专门模型。

> 许可：sherpa-onnx 与 onnxruntime 为 Apache-2.0/MIT；模型目录内各自带 `LICENSE`，上线前需逐个核对并写进第三方声明（尤其 VITS 系列的训练数据许可）。

## 6. 目标架构

```text
浏览器（webapp）                          Bun 服务进程（唯一监听 :34096）
┌───────────────────────┐                ┌────────────────────────────────────┐
│ 麦克风 → AudioWorklet │  PCM s16le     │ Fastify                            │
│   ↓ 16k 单声道        │ ─────────────► │  POST /api/speech/asr              │
│ 输入框插入文字        │ ◄───────────── │   → speech/queue → worker          │
│                       │   JSON text    │                                    │
│ 喇叭按钮 / 自动朗读   │  JSON          │  POST /api/speech/tts              │
│ 句子队列 → WebAudio   │ ─────────────► │   ├─ macOS: spawn say → WAV        │
│                       │ ◄───────────── │   └─ 其他: sherpa OfflineTts        │
└───────────────────────┘  audio/wav     │                                    │
                                          │ speech/worker.ts                   │
                                          │  sherpa-onnx-node（同步调用）      │
                                          │  OfflineRecognizer（+可选 TTS）    │
                                          │                                    │
                                          │ speech/model-store.ts              │
                                          │  <dataRoot>/speech/models/…        │
                                          └────────────────────────────────────┘
```

TTS 是 provider 抽象：`say`（macOS，默认）/ `sherpa`（跨平台）/ `cloud`（后续）。ASR 首版只有 `sherpa`。
`say` 不走 worker，直接在服务端 `Bun.spawn` 一个短命进程，输出临时 WAV（同文本可命中缓存），因此不占常驻内存，也不受 NAPI 崩溃影响。

### 与既有架构约束的对应

| 约束 | 处理 |
| --- | --- |
| 禁止 `opencode serve` / 子进程跑 OpenCode | 不涉及；语音 worker 只加载 sherpa-onnx |
| Fastify 是唯一监听层 | 语音路由注册在现有 Fastify 实例上 |
| 200 个 operation 全量注册 | 不动 `operations.generated.ts` / `openapi.json`；语音是独立的非契约路由 |
| 不加自定义 WebSocket RPC | 全程 HTTP；流式识别改用「分块 POST + 轮询结果」 |
| server 只做通用原子能力 | `/api/speech/*` 只接受音频字节和纯文本，不含聊天/UI 语义；断句、跳过代码块、自动朗读都在 webapp |
| 存储边界 | 模型进 `<dataRoot>/speech/models/`；不写用户项目目录 |
| 日志 | 不记录音频、转写文本、朗读文本，只记时长/RTF/错误码 |

### 进程模型（需要拍板）

| 方案 | 优点 | 风险 |
| --- | --- | --- |
| **worker_threads** | 实现简单，与现有单进程结构一致，无 IPC 边界争议，主线程不阻塞 | 原生崩溃可能带走整个 Bun 进程（实测 `terminate`/`generateAsync` 都是整进程崩溃） |
| **子进程 + stdio NDJSON** | 崩溃隔离彻底；可安全 kill 实现空闲卸载/重启；实测 IPC 仅 2–6ms | 触碰「不新增 stdio RPC」的字面边界，需确认算不算内部实现 |
| 独立监听端口 sidecar | 隔离 + 可用 HTTP | 违反「Fastify 唯一监听层」，不采纳 |

建议：**P1 先用 worker_threads 打通链路；soak 测试若出现原生崩溃，再切子进程**（届时你拍板边界问题）。两种方案共用同一个 worker 脚本和队列，切换成本只有几十行。

无论哪种，都只用**同步** `generate()` / `decode()`，不调用 `generateAsync()`，不调用 `worker.terminate()`。

## 7. 接口设计（建议）

```http
GET  /api/speech/status
  → { asr: { ready, loading, modelId }, tts: { provider, ready, voice }, models: [...] }

POST /api/speech/asr
  Content-Type: application/octet-stream
  X-Audio-Sample-Rate: 16000
  X-Audio-Format: pcm-s16le
  body: 原始 PCM（≤ 10MB ≈ 5 分钟）
  → { text, lang, durationMs, rtf, truncated }

POST /api/speech/tts
  { text, voiceId?, speed? , provider?: "auto" | "say" | "sherpa" }
  → audio/wav（整句 PCM16），响应头 X-Speech-Provider / X-Speech-Voice

GET  /api/speech/voices
  → [{ id, name, lang, provider, gender? }]   // macOS: 来自 `say -v '?'`

GET  /api/speech/models
  → [{ id, name, kind, bytes, installed, license }]

POST /api/speech/models/:id/install   → { jobId }
GET  /api/speech/models/:id/install   → { state, received, total, error? }

POST /api/speech/warmup
  → { ready }
```

错误语义（沿用 `server/src/api/errors.ts`）：

- `409 SpeechModelMissing`：模型未安装
- `415 SpeechUnsupportedAudio`：采样率/格式不支持
- `429 SpeechBusy`：队列已满（上限 32）
- `504 SpeechTimeout`：单次推理超时（ASR 60s / TTS 120s）
- `502 SpeechWorkerFailed`：worker 退出，已自动重启

流式识别（P3，可选）：`POST /api/speech/asr/chunk?id=…` 每次 300ms 音频返回当前文本，`POST /api/speech/asr/end?id=…` 返回终稿。仍是普通 HTTP，不需要 WebSocket。

## 8. 前端集成点（文件级）

| 位置 | 改动 |
| --- | --- |
| `webapp/src/services/speech.ts`（新增） | `SpeechRecorder`（getUserMedia + AudioWorklet + 降采样 + 静音检测）、`transcribe()`、`SpeechPlayer`（句子队列、预取 2 句、可打断）、偏好读写 |
| `webapp/src/components/Chatbot/index.tsx`（`composer__tools`，约 3567 行） | 麦克风按钮：空闲/录音/转写三态；结束把文字插入光标处；Esc 取消；录音中不触发 Enter 发送 |
| `webapp/src/components/Chatbot/Chat.tsx`（`CopyButton` 旁，约 202 行） | 每条 assistant 消息加「朗读/停止」按钮，复用 copy-button 样式 |
| `webapp/src/components/SettingsModal/index.tsx` | 新增「语音」页签：模型安装状态/进度、音色、语速、自动朗读、跳过代码块、麦克风设备 |
| `webapp/src/styles/` | 录音波形/计时、安装进度条样式；沿用现有变量 |
| `webapp/src/services/api.ts` | 不改；语音走独立 `speech.ts`，避免污染官方 client |

文本清洗放在 webapp（属于 UI 语义）：
1. 去掉 ``` 围栏代码（默认跳过，可关）；
2. 行内代码、链接、强调符号降级为纯文本；
3. 表格/列表符号去掉，保留内容；
4. 按 `。！？；!?;\n` 切句，8–120 字/句，超长按逗号再切；
5. 单条上限 2000 字，超出提示「仅朗读前 2000 字」。

## 9. 交互设计要点

- **按住/点击**：点击开始、再点结束；连续静音 1.2s 自动结束；最短有效语音 0.3s（防误触）。
- **插入而非覆盖**：转写结果插入当前光标位置，保留已输入内容；识别中显示骨架占位。
- **可打断**：新消息发送、点停止、切会话时立即停止播放；同一时间只允许一个朗读队列。
- **自动朗读**：默认关；开启后只读新生成的 assistant 文本，不读历史；流式生成时按句边出边读。
- **代码块**：默认跳过并读一句「跳过一段代码」；可在设置里改为「读代码」。
- **首次使用**：点麦克风时若 ASR 模型未安装，弹「安装语音识别模型（约 230MB）」进度条，可取消、可断点续传；TTS 用系统 `say` 时无需下载。

## 10. 数据、打包与权限

- 模型目录：`<dataRoot>/speech/models/<modelId>/`，manifest 记录 `url / sha256 / bytes / files / license`。
- TTS 缓存：`<dataRoot>/speech/cache/tts/<sha1(text|voice|rate)>.wav`，LRU 200MB（`say` 与 sherpa 共用）。
- 下载：`*.partial` → 校验 sha256 + 文件头 → 解压 → 原子 rename；失败可续传；同时只允许一个安装任务。
- 打包：`runtime.tar` 增加 35MB（darwin-arm64 原生库）；ASR 模型不打进安装包，首次使用下载。
- 麦克风权限：工作台在系统浏览器打开，权限归浏览器（`127.0.0.1` 属安全上下文）；若未来改为内嵌 WebView，需要给 `Info.plist` 加 `NSMicrophoneUsageDescription`。
- 隐私：音频只发往本机 `127.0.0.1`，不出网；模型下载是唯一外网行为，需在设置里可见。
- 许可：`say` 用系统音色，无额外许可；sherpa 模型按各自 LICENSE 登记。

## 11. 分阶段落地

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| P0（0.5d） | 把 spike 收进 `server/src/speech/` 骨架：ASR worker、队列、模型清单、`/status`、`/voices` | 类型检查通过；`bun run test` 绿 |
| P1（1.5d） | 批式 ASR：录音→转写→插入输入框；模型安装流程 | 10s 语音 ≤ 300ms；中英混说可用；断网可用 |
| P2（2d） | TTS：`say` provider + 音色/语速选择 + 按句队列 + 设置页；自动朗读开关 | 单句首音 ≤ 1s；可打断；连续 100 句无崩溃 |
| P3（1.5d） | 流式识别（分块 POST）、sherpa TTS 兜底 provider、空闲卸载、同句缓存、情感标签展示 | 边说边出字延迟 ≤ 500ms；内存回落 |
| P4（按需） | 云 provider 插件化（含情感 TTS）、WASM 兜底、文件转写、音色克隆 | 由使用反馈决定 |

## 12. 风险与验收

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| Bun 原生崩溃 | 服务重启 | 只用同步调用；不 terminate；soak 测试（1000 次合成 / 200 次识别）；必要时切子进程（已验证可隔离，IPC 2–6ms） |
| 内存 850MB（仅 ASR） | 低配机器吃紧 | 懒加载、空闲卸载（子进程）、轻量 ASR 档（70MB 模型） |
| 模型下载 230MB | 首次体验差 | 进度可见、可取消、断点续传、内网镜像、轻量档 |
| 英文术语读错 | 朗读可用性 | 默认系统 `say`；术语替换表（`sherpa-onnx` → `sherpa onnx`）；sherpa TTS 仅作兜底 |
| 中文音色依赖系统 | 音色选择受限/缺失 | 启动时枚举 + 可用性降级；设置页显示实际可用音色；后续可加音色克隆（ZipVoice） |
| 同音错字 | 输入返工 | SenseVoice + ITN；P3 引入热词/上下文偏置（sherpa-onnx hotwords） |
| 许可不明 | 合规 | 每个模型登记 LICENSE 与来源；敏感模型不内置 |

**性能目标**：ASR 10s ≤ 300ms；TTS 单句首音 ≤ 1s（`say` 固定 0.5s + 队列预取）；播放不中断；连续 100 句无崩溃。

**测试清单**：
- 单元：manifest/sha256 校验、PCM→WAV、切句/清洗、队列顺序与超时、错误码映射。
- 端到端：fixture wav 转写（无模型时跳过）、`/tts` 返回可解码 WAV、模型安装失败回滚。
- 稳定性：1000 次合成、200 次识别、worker 崩溃后自动恢复。
- 约束回归：`bun run typecheck` / `bun run test` / `bun run contract:check` 全绿，200 个 operation 不变。

## 13. 需要你拍板的决策

1. **是否接受新增 `/api/speech/*` 和 `sherpa-onnx-node` 依赖**（安装包 +35MB，接口不属于官方契约）。
2. **TTS 默认走哪条**：系统 `say`（0MB、0.5s/句、中英混读好，仅 macOS，推荐）还是 sherpa 模型（跨平台，但 140–163MB 且英文术语会漏读）。
3. **ASR 默认档位**：SenseVoice int8（228MB，推荐）还是 zipformer-zh-14M（70MB，精度低）。
4. **进程模型**：先 worker_threads（实现简单），崩溃率不达标再切子进程（隔离好，但需确认是否算「stdio RPC」）。
5. **流式识别是否进 P1**：不进则先做「说完出整段」，交互简单、体验稳定。

拍板后我可以直接开始 P0/P1，把 spike 代码整理进 `server/src/speech/` 与 `webapp/src/services/speech.ts`。
