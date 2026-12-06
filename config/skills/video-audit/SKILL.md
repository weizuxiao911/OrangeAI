---
name: 视频交付自检
description: 对照用户要求与 style-spec.json 自检成片、封面、字幕、口播稿与素材来源，输出问题与修复清单。
---

# Skill: 视频交付自检

> **执行以 `video-production` 技能为准。** 时间轴、配音速率、渲染确定性、门禁与物料清单的规则都在那里；
> 本技能只描述本阶段做什么，冲突时以 `video-production/SKILL.md` 为准。
> 通用脚本在 `video-production/scripts/kit/`，不要在本技能里再造一套。
> 本技能的脚本仅作阶段辅助；产物必须符合 `video-production/templates/` 与 G1–G6 门禁，不得另立时间轴或门禁。

补充：以 `kit/audit.py` 的 G1–G6 为准，FAIL 不得交付；报告贴实测数字。

质检员角色在交付前调用。自检不替用户做价值判断，只核对规格一致性与产物完整性。

## 命令

```bash
python3 scripts/audit.py --workspace <workspace>
```

## 检查项

- style-spec.json / script.json 存在且结构完整
- clips/plan.json 中所有片段状态为 done 且文件存在
- dist/final.mp4 存在且非空
- dist/manifest.json 存在
- assets.json 中每个外部素材有来源与授权信息
- 输出 `dist/audit.json`：`ok`、问题列表、修复建议
