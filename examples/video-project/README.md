# 视频项目结构示例（工单驱动版）

本目录是**改造后视频项目的完整结构样例**，数据取自《狼王梦》复盘的真实规格，用于复核新机制。

对照旧结构：新增 `workorders.jsonl`（工单台账）；`style-spec.json` 新增 `delivery` 段（数值单一事实源）；`state.json` 的 `done` 必须与工单 `accepted` 一致。

## 目录树

```
<workspace>/
├── .video/
│   ├── state.json            # 进度真源（AI 写，UI 只读）
│   ├── workorders.jsonl      # 工单台账：派工→提交→复核→退回（总制片写，子专家只提交）
│   ├── edits.jsonl           # 用户在 UI 的编辑记录（UI 写，AI 读）
│   ├── brief.md              # 选题策划产出
│   ├── script.json           # 编剧产出：scenes/lines/beats
│   ├── style-spec.json       # 导演产出：canvas/palette/type/subtitle + delivery
│   ├── assets/
│   │   ├── manifest.json
│   │   └── SOURCES.md
│   ├── vo/
│   │   ├── s1_1a.wav …       # 逐 beat 配音
│   │   └── durations.json
│   ├── build/
│   │   ├── timeline.json     # 唯一时间源
│   │   └── audio_mix.m4a
│   ├── frames/               # 逐帧渲染（实拍剪辑可为空）
│   └── dist/
│       ├── 01_<名>_竖屏_1080x1920.mp4
│       ├── 03_封面_竖屏.png
│       ├── 06_字幕_中文.srt
│       ├── 07_口播稿_时间码.md
│       ├── 08_纯人声.mp3
│       ├── 09_素材来源.md
│       └── 10_自检报告.md
├── 待剪辑素材/               # 客户原始素材（只读）
├── 参考片/                   # 抖音/B站解析产物
└── douyin/<id>/              # 抓下来的参考视频与 info.json
```

## 权力关系（写死在工单状态机里）

| 角色 | 可做 | 不可做 |
| --- | --- | --- |
| 视频创作专家（总制片） | `init` / `create` / `review` / 质检兜底 / 对接使用者 | 把子专家 PASS 直接当交付 |
| 子专家（8 个） | 查工单 / 干活 / `submit` | `review` / 直接问客户 / 自行进入下一阶段 |
| UI 表现层 | 只读 `state.json` 与 `workorders.jsonl` | 写工单 |

## 工单状态机

```
pending（建档待派）→ assigned（已派）→ submitted（已交）→ accepted / rejected
rejected → 再次 create → 新轮次 seq 递增（历史保留，供 UI 展示）
```

## 关键文件

1. `style-spec.json` — `delivery` 段是语速/字幕/单镜/响度/BGM/字号的唯一事实源，专家与脚本都从这里读
2. `workorders.jsonl` — 每行一个工单，本例展示一个被退回重做的完整轮次
3. `state.json` — 进度真源，`done` 与工单 `accepted` 必须一致
4. `10_自检报告.md` — 质检员只给 G1–G7 实测数字，达标判定在总制片

## 已有项目 / 中途切换

补跑 `workorder.py init --project <dir>`：幂等建档，按 `state.json` 的 `done` 回填为 `accepted`，其余为 `pending`。详见 `workorders.jsonl` 的 `review_note`。
