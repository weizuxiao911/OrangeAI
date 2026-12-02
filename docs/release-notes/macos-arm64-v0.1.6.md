## 橙子AI v0.1.6（macOS arm64）

这一版把两个新技能补进默认交付：B 站素材解析与视频制作。新装用户直接可用，老用户升级后自动同步。

### 新增内置技能

- `bilibili-capture`：把 B 站链接、BV 号或 b23.tv 短链解析成工作区里的视频、封面、UP 主信息、简介、字幕和分镜参考帧。自动探测 `yt-dlp` / `ffmpeg`，缺依赖时先征求同意再安装。
- `video-production`：用本地 TTS + 程序化渲染 + `ffmpeg` 产出完整宣传片 / 讲解视频，覆盖分镜、配音、横屏 16:9 与竖屏 9:16 渲染、混音、封面、海报和口播稿。

### 升级同步

- 应用启动时会把 bundle 内的 `skills/` 同步到用户配置目录；旧版本安装的用户升级到 0.1.6 后无需手动复制，用户自建技能与插件不会被覆盖。
- 运行时打包仍然只携带一个 `runtime.tar`，保持符号链接不变。

### 说明

- 安装包仍是 ad-hoc 签名、未公证；首次打开若被系统拦截，按 README 的方式手动放行。
- `video-production` 依赖 `ffmpeg`、Python 3.9+（Pillow、numpy）和 CosyVoice2 本地权重；`bilibili-capture` 依赖 `yt-dlp` 与 `ffmpeg`。缺失时技能会先检测并给出安装建议。
- 外部 CDN 脚本会被预览沙箱拦截；需要完整联网交互的页面请用「外部打开」。

完整提交记录见 [Full Changelog](https://github.com/weizuxiao911/OrangeAI/commits/macos-arm64-v0.1.6)。
