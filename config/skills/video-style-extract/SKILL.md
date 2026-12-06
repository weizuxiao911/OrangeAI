---
name: 视频风格抽取
description: 把参考视频解析产物拆解成详细分镜级 style-spec.json，供视频创作团队执行和质检；用于复刻同风格视频。
---

# Skill: 视频风格抽取

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：拆出的 `style-spec.json` 必须包含 canvas、palette、type、subtitle 几何、safe_area、assets 清单；这些字段是渲染与质检的输入。

输入参考视频解析产物（抖音/B站素材抓取结果或本地视频分析），输出 `<workspace>/.video/style-spec.json`。复刻不是套模板：必须拆到镜头、元素、来源与生成指令级别。

## 命令

```bash
python3 scripts/style_spec.py init --title "标题" --duration 60 --ratio 9:16 \
  --style "国风,慢节奏" --out <workspace>/.video/style-spec.json
python3 scripts/style_spec.py check --spec <workspace>/.video/style-spec.json
```

## 必须拆出的字段

- `meta`：题材、受众、时长、比例、交付格式
- `style`：配色、字体、字幕样式、配乐/音效、节奏
- `assets`：每个元素的来源（提取 / 检索 / 生成 / 客户提供）、授权与生成指令
- `scenes[]`：逐镜头的景别、运镜、时长、字幕、画面元素、元素来源、生成/检索指令

## 工作流

1. 用 `douyin-capture` / `bilibili-capture` 解析参考视频，拿到视频、封面、简介、字幕、参考帧。
2. 按字段拆解并写入 style-spec.json；缺失元素用「视频素材地图」find，未命中则联网检索或生成。
3. `check` 通过后回显关键规格，由主专家用 question 与客户确认；客户拍板后锁版本。
4. 生成 1 镜样张，再用 question 确认方向，才进入全量渲染。
