---
name: B站素材解析
description: 把 B 站（bilibili）视频链接解析成工作区里的视频、封面、UP 主信息、简介、字幕和分镜参考帧。用户给出 BV 号、b23.tv 短链，或说"把这个 B 站视频存下来 / 扒下来看看风格"时使用。自动探测 yt-dlp，不让用户自己装工具。
---

# Skill: B站素材解析

把 `bilibili.com/video/BV...`、`b23.tv/...`、`av` 号解析成结构化素材，落到用户工作区。三类用途：存素材、读信息、学风格（抽帧看节奏、字幕、配色）。

下文 `scripts/` 指本技能目录；在配置根执行时写成 `skills/bilibili-capture/scripts/`。

## 什么时候用

- 用户给出 B 站链接 / BV 号 / b23.tv 短链
- 「把这个视频存下来」「看看这条视频什么样」「照着这个风格做」
- 需要封面、简介、UP 主、时长、字幕文本

不要用于：付费课程、充电专属、需要登录才能看的内容；不用于搬运他人作品对外发布。

## 使用流程

### 1. 探测（毫秒级，不下载）

```bash
scripts/bili.sh check
```

一行 JSON：`{"ready":true,"yt_dlp":"...","ffmpeg":"..."}`。
`ready=false` 时说明缺什么，征求用户同意后再装（`brew install yt-dlp ffmpeg`），不要擅自安装。

### 2. 解析 + 下载

```bash
scripts/bili.sh fetch "<链接>" --out "<工作区>/bili"
```

默认拉 1080p 以内最佳画质 + 音频合并 mp4，同时写出：

- `meta.json`：标题、UP 主、发布时间、时长、播放/点赞、简介、链接
- 封面 jpg
- 字幕 srt（若视频有 CC）
- stdout 最后一行 JSON：`status`、`title`、`uploader`、`duration`、`output_dir`、`files`

退出码：`0` 成功；`2` 依赖缺失；`3` 需要登录/大会员；`4` 链接无法识别；`1` 其他错误。

### 3. 只想要信息

```bash
scripts/bili.sh info "<链接>"
```

`--dump-single-json` 取标题、UP 主、时长、简介，不落盘。

### 4. 只想要风格参考帧

```bash
scripts/bili.sh frames "<链接或本地 mp4>" --every 3 --out "<工作区>/bili/frames"
```

按秒抽帧并拼 `contact.png` 联系表，快速判断分镜密度、字幕样式、配色。

## 约定

1. **工具对用户不可见**：用户只给链接，别让他记命令、别让他装依赖。
2. **产物只写工作区**，不写配置根、不写系统临时目录。
3. **Cookie 不外发、不打印**；需要登录态时用 `--cookies-from-browser` 并先告知用户。
4. **失败给具体下一步**：403/风控 → 让用户提供浏览器 Cookie；大会员内容 → 说明无法获取；短链失效 → 让用户重新复制。
5. 引用他人视频做风格参考时，产出必须是自己的内容，不能直接搬运画面。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| `HTTP Error 403` | 加 `--cookies-from-browser safari`（或 chrome）重试；仍失败说明要登录 |
| 只有画面没声音 | 格式选择器用 `bv*+ba`，分别取流再合并 |
| 下载到的是分P第一集 | 用 `?p=N` 指定，或按 meta 里的 pages 逐条拉 |
| 字幕为空 | B 站多数视频无 CC，属正常；要文案就转 ASR |
| 速度慢 | 加 `--concurrent-fragments 4`，不要限速 |
