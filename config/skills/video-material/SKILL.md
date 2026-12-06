---
name: 视频素材地图
description: 公共视频素材库的文件地图与按需检索（Markdown 地图 + JSON 索引）。用于阶段一复刻时拆解元素、检索/生成缺失素材、把可复用资产回流公共库；不写死素材目录。
---

# Skill: 视频素材地图

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：官方素材优先，抓取失败如实上报；每个素材登记来源与授权提示。

按「地图型 RAG」维护公共视频素材：先读 `map.md` 判断类目方向，再读 `manifest.json` 精确筛选，最后才加载原始素材。给 AI 一根葱，不是端来一整个冰箱。

下文 `scripts/` 指本技能目录。公共目录默认位于应用数据根，可用 `CHENGZI_VIDEO_ASSETS` 覆盖。

## 命令

```bash
python3 scripts/material.py init
python3 scripts/material.py add --kind clip --path /abs/path.mp4 --tags "国风,慢节奏,字幕卡" --source <url> --license <许可摘要> --copy
python3 scripts/material.py find --kind clip --tags "国风,慢节奏"
```

## 约定

- `map.md`：人读人改的类目地图；改目录或标签后立刻生效。
- `manifest.json`：机器可读索引，记录路径、kind、标签、来源、授权、尺寸/时长、sha256。
- 客户私有素材默认留项目工作区；只有明确可复用/已脱敏的资产才 `--copy` 进入公共库。
- 公共素材被引用时写进交付清单的来源信息。

## 工作流

1. 主专家对齐需求后，先 `find` 地图，召回少量精确候选。
2. 命中则加载素材；未命中则联网检索或生成，生成后用 `add --copy` 回流公共库并写地图。
3. 检索/生成结果写入 `<workspace>/.video/assets.json`，供交付清单引用。
