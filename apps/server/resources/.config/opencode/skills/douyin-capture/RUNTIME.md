# RUNTIME.md — 抖音素材抓取.runbook

## 为什么不用 yt-dlp 当主路径（实测，2026-12-01）

| 尝试 | 结果 |
|---|---|
| 短链免登录还原 | ✅ 3 个 `v.douyin.com` 均 302 到 `iesdouyin.com/share/video/{id}`，无需 Cookie |
| iesdouyin SSR（`_ROUTER_DATA`） | ❌ 只剩 `itemId`/`serverToken`/AB 参数，无 `desc`/`playAddr`/作者/统计 |
| 内部接口裸调 `/web/api/v2/aweme/iteminfo/` | ❌ 200 但 body 为空，下发 `x-ms-token`，需 `a_bogus` 签名 |
| yt-dlp 无 Cookie | ❌ `Fresh cookies (not necessarily logged in) are needed` |
| yt-dlp + Chrome Cookie | ❌ 提取 1426 个 Cookie，但跳到 `www.douyin.com/video/{id}` 后 `web detail JSON` 返回 403 |
| Playwright 打开页面 + 拦截 `aweme/detail` | ✅ 200，完整 `aweme_detail`，含文案/作者/统计/无水印直链 |
| 带 `Referer: https://www.douyin.com/` 下载 `play_addr` | ✅ 成功（实测 1.45MB mp4） |

**结论**：主路径走 Playwright 拦截；yt-dlp 不参与。

## 链接形态

- 短链：`v.douyin.com/xxxxx/`
- 长链：`douyin.com/video/{id}`
- 分享页：`iesdouyin.com/share/video/{id}/`
- 口令文本：`7.87 xxx 复制打开抖音... https://v.douyin.com/xxxxx/ ...`

`parse_link.py` 用正则从任意文本中提取第一个 `https?://v.douyin.com/[^\s]+`，再交给浏览器跟随跳转。视频 ID 最终从拦截到的 `aweme_detail.aweme_id` 取，不从 URL 猜。

## 拦截机制

页面加载时自己的 JS 会请求：

```
https://www.douyin.com/aweme/v1/web/aweme/detail/?...&aweme_id={id}&...
```

Playwright 的 `page.on("response")` 捕获该响应，`resp.json()["aweme_detail"]` 即完整数据。页面自身持有有效签名，我们不需要复现 `a_bogus` / `X-Bogus` / `msToken`，也不需要操作 Cookie。

等待窗口：最多 15 秒（30 次 × 500ms）。超时按 `3` 或 `4` 分类退出。

## 关键字段

| 用途 | 字段 |
|---|---|
| 视频 ID | `aweme_id` |
| 作者文案 | `desc` |
| 作者 | `author.nickname` / `author.unique_id` / `author.avatar_thumb.url_list[0]` |
| 统计 | `statistics.digg_count` / `comment_count` / `collect_count` / `share_count` / `play_count` |
| 发布时间 | `create_time`（Unix 秒） |
| 时长 | `video.duration`（毫秒） |
| 封面 | `video.cover.url_list[0]` 或 `video.origin_cover.url_list[0]` |
| 无水印直链 | `video.play_addr.url_list[]`，优先第一个不含 `playwm` 的 |
| 带水印地址 | `video.download_addr.url_list[]`（URL 含 `watermark=1`）——**不要优先用** |
| 图文帖 | `images[].url_list[]`，此时 `play_addr` 为空 |
| 背景音乐 | `music.title` / `music.author` |

## 下载

- 请求头：`User-Agent`（桌面 Chrome）+ `Referer: https://www.douyin.com/`
- 直链有时效，拦截到后立刻下载，不缓存 URL
- 单文件上限 500MB；写盘前先检查 `Content-Length`
- 图文帖逐张下载到 `images/`，命名 `01.jpg`、`02.jpg`…

## 浏览器选择（自举顺序）

1. 系统 Chrome：`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`（macOS）
2. Playwright 自带 chromium：`~/.cache/ms-playwright/chromium-*`
3. 都没有 → `bootstrap` 安装（需用户同意）

headless 模式即可；遇到验证码时按 SOP 交给用户手动处理，脚本不尝试绕过。

## 退出码

| 码 | 含义 |
|---|---|
| `0` | 成功 |
| `1` | 一般错误（网络、解析、写盘） |
| `2` | 依赖缺失（Python / playwright / 浏览器） |
| `3` | 风控/验证码/需登录 |
| `4` | 主路径结构失效，需第三方 API |
| `5` | 参数错误（链接无法识别） |

## 工具清单

- `douyin.sh` — 统一入口：`check` / `fetch` / `bootstrap` / `transcribe` / `api`
- `parse_link.py` — 文本 → 链接
- `fetch.py` — Playwright 拦截 + 下载 + 落盘 + JSON 摘要
- `api_fetch.py` — 第三方接口兜底，字段归一化
- `transcribe.py` — ASR 占位（需本地模型或 API Key）
- `check.py` / `bootstrap.sh` — 探测与自举

## Troubleshooting

1. **拦截不到 detail**：先确认 `check` 就绪；若页面标题含"验证"，按退出码 `3` 引导用户手动过验证。
2. **下载 403**：直链过期，重新跑一次 `fetch`，不要复用旧 URL；确认带 `Referer`。
3. **拿到图文帖**：`play_addr` 为空但 `images` 非空，属正常，按图集落盘。
4. **yt-dlp 报错**：不要回头改 yt-dlp 参数，它的 Douyin extractor 在当前版本对 `aweme/detail` 返回 403，主路径不用它。
5. **不要写 Cookie 到日志**：所有 HTTP 错误只记录状态码与域名，不记录 headers。
6. **工作区边界**：`--out` 必须是用户工作区路径；脚本拒绝写到配置根 `runtime/.config/opencode` 本身（临时探测产物除外，放其下 `.tmp/`）。
