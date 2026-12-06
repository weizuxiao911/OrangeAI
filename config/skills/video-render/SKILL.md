---
name: 视频画面渲染
description: 按 style-spec.json 与 script.json 分段渲染画面片段，支持断点续传；不输出占位敷衍内容。
---

# Skill: 视频画面渲染

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：禁止整镜非整数缩放与截图持续位移；帧号必须连续，渲完看 `missing` 为 0。

按镜头规格渲染画面。长视频默认分段渲染并支持断点续传：已完成片段不重渲，失败只重渲未完成片段。

## 命令

```bash
python3 scripts/render.py plan --spec <workspace>/.video/style-spec.json --script <workspace>/.video/script.json --out <workspace>/.video/clips
python3 scripts/render.py status --out <workspace>/.video/clips
python3 scripts/render.py clip --out <workspace>/.video/clips --id s1 --image /path/to/frame.png --duration 3.5
```

## 约定

- `plan.json` 记录每个镜头的 id、时长、状态（pending / done / failed）
- `clip` 接受真实画面素材（图片/视频）并生成片段；没有输入时明确报错，不生成空镜占位
- 渲染失败自动重试有限次数，失败后切换方案或降级规格并如实汇报
- 产物写入 `<workspace>/.video/clips/`，不写配置根
