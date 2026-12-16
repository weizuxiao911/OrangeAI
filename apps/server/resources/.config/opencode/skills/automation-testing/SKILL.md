---
name: automation-testing
description: 端到端自动化测试的执行方法：用例设计（等价类、边界、异常、权限、并发），用 Playwright 无头/显式浏览器、CDP、AppleScript 驱动本机应用、curl 测接口，收集证据并输出标准测试报告。用户要跑自动化测试、写测试脚本、做网页或 APP 的回归、或要一份测试报告时使用。
---

# Skill: 自动化测试

把"测一下"变成可复现的执行与可追溯的报告。

## 1. 用例设计

从验收标准出发，每条用例写清：编号（从 1 起）、前置、步骤、预期、优先级。

覆盖维度：
- 正常流：主路径，一次只变一个条件。
- 边界：空值、0、最大长度、超长、特殊字符、时区/编码。
- 异常：非法参数、网络失败、超时、重复提交。
- 权限：未登录、越权、跨会话访问。
- 并发与幂等：同一请求重复提交、并发写同一资源。

## 2. 执行工具

### Web（无头 / 显式）

项目里有 Playwright 时优先用它：

```bash
bun add -d playwright
bunx playwright install chromium
```

```ts
import { chromium } from "playwright"
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.goto("http://127.0.0.1:34096/session")
await page.getByRole("button", { name: "新建对话" }).click()
await page.screenshot({ path: ".tmp/case-01.png" })
await browser.close()
```

没装 Playwright 时，用 CDP 驱动本机 Chrome（Bun 脚本 + WebSocket），不额外引入依赖。

### 本机应用（APP）

- macOS：`osascript` + System Events 模拟点击与键盘；先用 `open -a` 启动。
- 应用内 webview：找到调试端口后用 CDP 连接。
- Windows：PowerShell + UIAutomation。

### 接口

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$BASE/api/session" -H 'content-type: application/json' -d '{}'
```

## 3. 硬规则

- UI 验证时新开自己的标签页，**不复用、不关闭**用户正在看的标签页；结束后关掉自己的（用户说保留时除外）。
- **不设置浏览器窗口尺寸**，用真实窗口验证自适应。
- 不等待 `sleep` 猜加载：用选择器/响应/事件等待。
- 每条失败用例保留证据：截图、请求/响应、日志、复现命令。
- 临时脚本放 `.tmp/`，交付前删除；报告落工作区。

## 4. 缺陷分级

| 级别 | 判据 |
| 阻断 | 主流程不可用、数据损坏、崩溃 |
| 严重 | 核心功能错误、无提示失败、权限越界 |
| 一般 | 次要功能错误、边界问题、体验明显受损 |
| 建议 | 文案、样式、优化建议 |

## 5. 报告模板

```md
# 测试报告：<对象>（<日期>）

## 结论
可交付 / 有条件可交付 / 不可交付

## 环境
<版本、地址、浏览器、账号、数据>

## 概览
- 用例 N：通过 X，失败 Y，阻塞 Z
- 缺陷：阻断 a，严重 b，一般 c，建议 d

## 用例明细
| # | 用例 | 优先级 | 结果 | 证据 |

## 缺陷清单
1. [严重] <标题>；复现：…；预期：…；实际：…；证据：…

## 风险与建议
```

## 6. 反模式

- 没跑就写报告、把"应该没问题"当通过。
- 只测主路径，不测空值和权限。
- 测试脚本依赖固定窗口尺寸或用户当前标签页。
- 证据截图被覆盖，无法回溯。
