---
name: 视频制作管线
description: 视频项目的唯一执行管线（时间轴→配音→渲染→合成→自检）。用户要做视频、复刻风格、改片、补物料时使用；所有视频子专家必须按本技能的规则和脚本执行，不各自发明流程。
---

# 视频制作管线（唯一事实来源）

一条片子从 `script.json` 到 `dist/` 的全部规则。其他 `video-*` 技能、9 个视频专家都指向这里；**冲突时以本文件为准**。

### 阶段辅助技能（不得另立流程）

| 技能 | 只负责 | 必须服从 |
| --- | --- | --- |
| `video-material` | 公共素材地图（Markdown 地图 + JSON 索引）与按需检索 | 不另立素材门禁；公共素材只作候选，使用时写来源 |
| `video-style-extract` | 从参考视频拆出风格/镜头规格 | 产物必须符合 `templates/style-spec.json`，不另立 schema |
| `video-script` | 生成脚本文本骨架 | 必须符合 `templates/script.json` 的 beats 结构 |
| `video-render` | 分段渲染辅助 | 时间只能用 `kit/timeline.py`，禁止另算游标 |
| `video-assemble` | 合成辅助 | 物料清单以 `kit/assemble.py deliver` 为准 |
| `video-audit` | 自检辅助 | 门禁以 `kit/audit.py` 的 G1–G6 为准 |

## 0. 项目结构

```
<project>/                     # 即会话工作区里的 .video/
├── state.json           # 唯一进度真源（AI 写，UI 只读）
├── workorders.jsonl     # 工单台账：派工→提交→复核→退回（总制片写，子专家只提交；UI 只读）
├── edits.jsonl          # 用户在 UI 的编辑记录（UI 写，AI 读）
├── script.json          # 台词：scenes[].lines[].beats
├── style-spec.json      # 风格与画布（比例、配色、字体、字幕、素材清单）
├── assets/              # 官方图标 / 真实界面截图 / 生成图
├── vo/                  # 逐句配音 wav + durations.json
├── frames/              # 逐帧图片（可断点续传）
├── build/               # timeline.json / audio_mix.m4a / 中间产物
└── dist/                # 交付物（成片 / 字幕 / 口播稿 / 10_自检报告.md）
```

### 状态契约（AI 与 UI 共用一份事实，硬规则）

1. **`.video/state.json` 是唯一进度真源**。UI 的「制作阶段」直接读它，不得另立进度文件或只在对话里说「已完成」。
2. 每个阶段产物落盘后立刻回写：

   ```bash
   python3 scripts/kit/state.py set --project <dir> --stage 配音师 --status done --agent 配音师 --note "32 句 / 58.2s"
   ```

3. 交接给下一个专家前、以及收尾交付前，必须跑一次幂等自检：

   ```bash
   python3 scripts/kit/state.py sync --project <dir>
   ```

   产物齐了会自动标 done；产物缺失会把 done 回退为 pending —— 状态永远与磁盘一致。
4. `audit.py` 会把结论写进 `dist/10_自检报告.md`；写完再 `set 质检员 done`。
5. 用户在 UI 里改动的记录追加在 `.video/edits.jsonl`（每行 JSON：`ts / actor / target / before / after`）。**接手任何改片、补物料、重跑任务前先读它**，只重跑受影响部分（`tts_batch --only`、`render --start/--end`、`assemble` 增量），不要整片重来。

### 工单契约（派工与验收的唯一通道）

> 后续 UI 表现层直接读 `.video/workorders.jsonl` 渲染工单时间线，AI 与 UI 共用这一份事实。

1. **项目建档即建账**：`state.py init` 同步调用 `workorder.py init`，按 `state.json` 回填已完成阶段为 `accepted`、未完成为 `pending`。已有项目 / 中途切到本机制时补跑 `workorder.py init --project <dir>`，幂等不覆盖。
2. **总制片派工**：`workorder.py create` 写清 task / deliverable / baseline（引用 `delivery` 指标）；工单 `assigned` 后子专家才开工。
3. **子专家提交**：`workorder.py submit`，只能提交指派给自己的工单，无复核权。
4. **总制片复核**：`workorder.py review --result pass|fail`；`fail` 置 `rejected`，再次 `create` 开新轮次（seq 递增），历史轮次保留供 UI 展示。
5. **阶段准入**：`state.py` 的 `done` 与工单 `accepted` 必须一致；不一致按未完成处理，不许进入下一阶段。

## 1. 五条铁律（违反必出事故）

1. **时间轴只算一次**：`timeline.py` 同时产出「绝对时间（给音频/字幕）」和「镜头相对时间（给画面）」。禁止在别处再用「只累加句长」的游标算时间——那会漏掉句间/行间/镜头间隔，音轨整体前移并累积。
2. **画面只吃相对时间**：场景内元素用 `data-at`（相对本镜头开始），字幕/音轨只吃绝对时间。跨镜头复用元素时必须换成本镜头的相对值。
3. **完全确定性**：同一 `t` 必须渲染出同一帧。禁止 CSS 无限动画、`Math.random()`、依赖真实时钟的动画；漂浮/闪烁都要写成 `t` 的纯函数。
4. **静止段必须真静止**：任何信息元素（截图、卡片、图标、文字块）都不许持续位移；不许对整镜做非整数缩放。要动只动入场（生长/回弹）与功能性动效（光标、进度条）。
   「轻微漂浮」不是特效，是缺陷——它会让人以为画面在抖，也会让细文字逐帧重采样闪烁。
5. **素材必须是官方的或真实的**：产品页用官方站点截图（`capture.py`），图标用官方 SVG/App 图标；禁止手绘仿 logo、禁止占位图。

## 2. 管线命令

```bash
# 1) 配音（逐短句 + 速率校验，输出 vo/*.wav 与 vo/durations.json）
python3 scripts/kit/tts_batch.py --project <project>

# 2) 时间轴（唯一时间源，自带一致性校验）
python3 scripts/kit/timeline.py build --project <project>
python3 scripts/kit/timeline.py check --project <project>   # 门禁 G1

# 3) 渲染（分片 + 断点续传；竖屏/横屏各一套 html）
python3 scripts/kit/render.py --project <project> --html render/index.html --out frames \
        --shard 0 --shards 3

# 4) 合成（音轨对位 → 成片 → 物料）
python3 scripts/kit/assemble.py audio --project <project>
python3 scripts/kit/assemble.py video --project <project> --frames frames
python3 scripts/kit/assemble.py deliver --project <project>

# 5) 自检（门禁 G1–G6，输出可读报告）
python3 scripts/kit/audit.py --project <project>

# 素材抓取（官方站点 → assets/）
python3 scripts/kit/capture.py --manifest assets/manifest.json --out assets
```

## 3. 质量标准（6 条门禁）

| 门禁 | 检查 | 通过线 |
| --- | --- | --- |
| G1 时间轴一致 | 每句绝对起点 = 所在镜头内相对起点 + 镜头偏移 | 偏差 < 0.01s |
| G2 音画对齐 | 抽 10 句（间隔大的）实测起声 vs 时间轴 | 平均 < 0.08s，最大 < 0.15s |
| G3 画面稳定 | 每镜头取静止段，**量渲染源帧**：帧间差 + 边缘像素位移 | 均值 < 1.2，位移 = 0px |
| G4 字幕 | 句数与音轨句数一致，单行 ≤ 19 字否则按标点断行 | 100% |
| G5 规格 | 分辨率/帧率/像素格式/响度 | yuv420p、响度 = `delivery.target_lufs ± 2`（不写死）、无黑场 |
| G6 物料齐 | 成片 + 封面 + 字幕 + 时间码口播稿 + 纯人声 | 缺一不过 |

## 4. 交付物（dist/）

```
01_<名>_竖屏_1080x1920.mp4
02_<名>_横屏_<WxH>.mp4        # 与参考片同比例；横屏必须重排，不能缩竖屏
03_封面_竖屏.png
04_封面_横屏.png（需要时）
05_海报_1080x1440.png（需要时）
06_字幕_中文.srt
07_口播稿_时间码.md
08_纯人声.mp3                  # 192k
09_素材来源.md
10_自检报告.md
```

## 5. 配音规范（CosyVoice2 本地）

- **一句 = 一个 beat**，长度 8–20 字；长句按逗号拆成 beats，字幕仍按整句显示。
- 语气指令必须短（一句话），长中文指令会被念进音频。
- 合成后按字数/时长校验 **3.0–7.5 字/秒**，越界自动换 `neutral` 指令重合成；仍越界则输出告警交人工判断。
- 逐句合成再做 `atempo` 微调（0.85–1.2），不要整段合成后变速。
- 每个 wav 先裁掉首尾静音再入轨，否则时间轴会虚高。

## 6. 渲染规范

- 画布尺寸由 `style-spec.json` 的 `canvas` 决定；竖屏 1080×1920、横屏按参考片（常见 1440×1080 或 1920×1080）。
- 安全区：竖屏底部 380px、右侧 120px 留给平台 UI；字幕条不进去。
- 字体：`PingFang SC` 正文、`HanziPen SC` 手写强调（少量）。
- 手绘质感用 `feTurbulence + feDisplacementMap`，位移 ≤ 2px；超过 3px 会糊字。
- 元素入场：`draw`（描边生长）/`pop`（缩放）/`rise`（上浮），时长 0.25–0.5s，绑定旁白节拍。
- 分片渲染 3 路并行，帧文件按全局序号命名，缺帧必须补齐后再合成（`ffmpeg -framerate` 遇缺帧会静默截断）。

## 7. 踩坑表（都是真实事故）

| 现象 | 根因 | 处置 |
| --- | --- | --- |
| 越到后面音画越不同步 | 另起游标只累加句长，漏掉句间/行间/镜头间隔 | 只用 `timeline.py`，跑 `check` |
| 截图细文字闪烁/抖动 | 整镜非整数缩放 + 元素持续位移 | 去掉整镜缩放；**任何卡片/截图/图标都不许持续位移**（手工写的 group 也要清） |
| 「漂浮」被当成效果 | 把 harmless 的装饰位移加到信息卡上 | 信息承载元素一律静止；动效只做入场 |
| 首帧全白 | 镜头 reveal 晚于第一个元素 | 首镜 reveal=0，标题 `at` ≤ 0 |
| 两章同屏 | 镜头窗口重叠 | 每镜可见窗口截止到下一镜 reveal |
| 配音念出指令 | 语气指令太长 | 指令 ≤ 1 句；速率越界回退 neutral |
| 某句被念两遍/拖长 | 模型重复 | 多采 3 次取时长最接近目标的 |
| 合成后音轨变快 | 输入采样率与输出不一致 | 统一 24k 处理、48k 输出，显式 `-ar` |
| 缺帧导致后半段被截断 | 分片残留缺号 | 渲染后核对帧数与编号连续性 |

## 8. 验收方式

```bash
python3 scripts/kit/audit.py --project <project>   # 打印 G1–G6
```

任何一条 FAIL 不得声称完成；修复后重跑，报告里贴实测数字。
