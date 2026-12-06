---
name: 视频脚本分镜
description: 根据 style-spec.json 生成逐场景口播稿与分镜 script.json，供配音和渲染使用。
---

# Skill: 视频脚本分镜

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：一句 = 一条字幕 = 一次卡点；长句在逗号处拆 beat，字幕仍按整句。产出必须能通过 `kit/timeline.py check`。

把客户确认的 `style-spec.json` 写成可执行的 `script.json`：一句 = 一条字幕 = 一次卡点。句子短、镜头明确、元素来源明确。

## 命令

```bash
python3 scripts/script_draft.py draft --spec <workspace>/.video/style-spec.json --out <workspace>/.video/script.json
python3 scripts/script_draft.py check --script <workspace>/.video/script.json
```

## 约定

- `voice.instruct` / `voice.speed`：配音语气与语速
- `scenes[].id` / `lines[]`：场景 ID 与逐句台词
- 每句对应一条字幕和一个卡点；不要整段合成
- 生成后交给主专家用 question 与客户对齐，再进入配音与渲染
