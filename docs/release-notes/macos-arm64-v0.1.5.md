## 橙子AI v0.1.5（macOS arm64）

这一版集中修右侧工作区的预览体验：媒体按容器缩放，HTML 直接渲染成网页。

### 工作区预览

- 视频与图片按内容区宽高做 `contain`：完整显示、不放大、不裁切、不出现滚动条；竖屏视频也会居中留边。
- HTML 文件默认渲染为网页预览，不再显示源码；点「编辑」仍然是源码文本框。
- HTML 预览会把本地样式表和脚本内联、把相对图片改写为工作区文件读取地址；预览运行在沙箱 iframe 中，禁止访问本地 API、表单、弹窗与 fetch/XHR。

### 验证

- 竖屏视频在 700×400 容器内实测 664×350，`scrollHeight === clientHeight`。
- headless Chrome 截图确认 HTML 内联样式、内联脚本、外链本地 CSS 均正常。
- `bun run typecheck`、`bun run test`（14 pass）、200 operation 契约检查通过。

### 说明

- 安装包仍是 ad-hoc 签名、未公证；首次打开若被系统拦截，按 README 的方式手动放行。
- 外部 CDN 脚本会被预览沙箱拦截；需要完整联网交互的页面请用「外部打开」。

完整提交记录见 [Full Changelog](https://github.com/weizuxiao911/OrangeAI/commits/macos-arm64-v0.1.5)。
