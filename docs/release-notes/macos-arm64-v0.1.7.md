## 橙子AI v0.1.7（macOS arm64）

这一版扩展工作区文件预览，并让文件列表宽度可调。

### 文件预览

- 图片新增 `svg`、`jpe`；按扩展名重建 Blob MIME，`image/svg+xml`、`image/gif`、`image/avif` 等不再空白或不解码，PNG/JPEG 原有行为不变。
- 新增 PDF 预览、CSV/TSV 表格预览（CSV/TSV 可切回源码编辑并保存原文）。
- 新增 `zip/tar/gz/tgz` 压缩包内容列表；其他二进制文件兜底为前 4KB 十六进制 + ASCII 预览。
- 文本类型补充 `ipynb`、`srt`、`vtt`、`ics`、`npmrc`、`yarnrc`、`tfvars`、`gitattributes` 等。

### 布局

- 工作区文件列表与内容区之间新增拖拽分隔条：拖动改变宽度并记住偏好；双击或 `Home` 恢复自适应；方向键微调。
- 自适应宽度随窗口增长（上限 420px），并移除工作区 1100px 宽度限制；窄窗口下仍上下排列。

### 内置技能

- 更新 `video-production`：明确通用管线与可替换画面层的分层，列出风格 A/B/C 的素材来源与边界。

### 说明

- 安装包为 ad-hoc 签名、未公证；首次打开若被系统拦截，按 README 的方式手动放行。
- 没有触发 CI / Release 流水线；本地构建后手动发布。

完整提交记录见 [Full Changelog](https://github.com/weizuxiao911/OrangeAI/commits/macos-arm64-v0.1.7)。
