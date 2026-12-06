---
name: 视频合成交付
description: 把配音、分段画面、字幕与封面合成成片，并打包口播稿、素材来源清单与工程文件。
---

# Skill: 视频合成交付

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：音轨按 `timeline.json` 的绝对时间对位，不要重算；输出必须 yuv420p / 立体声 / -16±2 LUFS / faststart。

输入 `<workspace>/.video/` 下的配音、clips、字幕、封面，输出 `<workspace>/.video/dist/` 成片与交付清单。

## 命令

```bash
python3 scripts/assemble.py --workspace <workspace> --ratio 9:16
```

## 约定

- 按 clips/plan.json 顺序拼接已完成片段；未完成片段明确报错，不跳过、不占位。
- 有 `audio/voice.wav` 时混入音轨；没有则输出无声成片并在交付清单标注。
- 字幕如有 `subtitles.srt` 则烧录；没有则标注缺失。
- 交付清单 `dist/manifest.json` 记录成片、封面、口播稿、素材来源、自检结果。
