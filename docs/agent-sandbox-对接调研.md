# 阿里云 Agent Sandbox 对接调研

调研对象：阿里云「智能体沙箱」Agent Sandbox。产品为 AI Agent 提供 VM 级隔离的运行环境，支持代码、浏览器、桌面、移动端四种沙箱形态。结论是：对接入口有两条，极速版走 E2B SDK/CLI（开发者 API），容器版走 Kubernetes API；绝大多数 Agent 应用对接选极速版，现有 E2B 应用可改配置直接接入。

## 结论

1. 对接选极速版还是容器版，取决于使用者是谁：Agent 开发者/业务团队用极速版，平台工程/基础设施团队用容器版。
2. 极速版兼容 E2B SDK，已有 E2B 应用只需替换 `E2B_API_KEY`、`E2B_API_URL`、`E2B_DOMAIN` 三个环境变量和模板即可接入，无需改业务代码结构。
3. 极速版有明确的兼容边界：Volume、Template V3、标签 API、E2B Metrics、Sandbox Logs 等不兼容或需走阿里云原生接口，对接前要逐项核对依赖。
4. 当前工作区没有可对接的现成代码；全盘搜索未找到 `cloud/sandbox` 或 `repo/sandbox` 仓库，历史 shell 记录显示 Java 模块 `cloud/sandbox`（包名 `top.cloudlab.sandbox`）曾被批量删除，当前文件系统中已不存在。

## 产品与形态

Agent Sandbox 为 Agent 提供代码执行、进程运行、文件操作、网络访问和状态管理能力，特点为百万级并发、毫秒级启动、VM 级隔离、兼容 E2B 与 Kubernetes API。

| 沙箱形态 | 提供能力 | 典型用途 |
| --- | --- | --- |
| 代码沙箱 | 命令、代码、进程、文件执行 | Coding Agent、代码解释器、数据分析、自动化测试 |
| 浏览器沙箱 | 无头或 GUI 浏览器 | Browser Agent、Deep Research、网页自动化与测试 |
| 桌面沙箱 | 完整桌面 GUI | Computer Use Agent、桌面软件自动化 |
| 移动沙箱 | 移动端应用操作 | 移动端 Agent、应用自动化与兼容性测试 |

Agent 与沙箱的关系有两种模式，对接时先确定用哪种：

1. Agent in Sandbox：Agent 主进程和任务环境都在沙箱内，适合长驻、持续执行、需要状态保持的 Agent。
2. Agent Use Sandbox：Agent 在沙箱外，把沙箱当隔离工具层调用，适合代码解释器、Browser Use、Computer Use、数据处理等按需场景。

## 两种接入方式

| 接入方式 | 适用对象 | 特点 | 典型需求 |
| --- | --- | --- | --- |
| 开发者 API（极速版） | Agent 开发者、应用开发团队 | API-first、开箱即用、按需弹性，不管理底层设施 | 快速集成、E2B 生态兼容、在线 Agent 服务、工具调用 |
| Kubernetes API（容器版） | AI 基础设施、平台工程团队 | K8s 原生、声明式管理，纳入企业基础设施 | 自定义环境、网络存储集成、批量编排、统一运维治理 |

极速版通过 E2B SDK 提供全托管能力；容器版通过 Kubernetes API 和 Sandbox 自定义资源管理，兼容 E2B 协议。

## 极速版对接步骤

### 前置条件

1. 拥有阿里云账号，开通函数计算服务和 Agent Sandbox 极速版功能。
2. 配置 RAM 用户权限，创建 Team（Team 是资源归属和隔离边界，API Key、Template、Sandbox、Volume 都归属 Team）。
3. 创建 API Key，设置过期时间，生产环境建立轮换机制。
4. 确认目标地域已开服，本机网络可访问该地域服务。
5. SDK 运行时：Python 3.10+ 或 Node.js 20.18.1+。

### 连接参数

通过环境变量传入，不要硬编码到代码、镜像、模板、日志或前端：

```bash
export E2B_API_KEY="<your-api-key>"
export E2B_API_URL="https://api.<region>.sandbox.aliyuncs.com"
export E2B_DOMAIN="<region>.sandbox.aliyuncs.com"
```

`<region>` 必须与极速版服务地域一致，API Key、API URL、域名、模板、Sandbox 不在同账号或同地域会认证失败或创建失败。新版 CLI 用 `E2B_API_KEY`，`E2B_ACCESS_TOKEN` 已废弃。

### 最小验证

Python（依赖 `e2b==2.51.0`、`e2b-code-interpreter==2.10.0`）：

```python
import os
from e2b_code_interpreter import Sandbox

sandbox = Sandbox.create(
    template="code-interpreter-v1",
    api_key=os.environ["E2B_API_KEY"],
    api_url=os.environ["E2B_API_URL"],
    domain=os.environ["E2B_DOMAIN"],
    timeout=300,  # 秒
)
try:
    print(sandbox.commands.run("echo hello").stdout.strip())
finally:
    sandbox.kill()
```

TypeScript（依赖 `e2b@2.51.0`、`@e2b/code-interpreter@2.8.0`，Node.js 22.19.0 验证）：

```ts
import { Sandbox } from "@e2b/code-interpreter";

const sandbox = await Sandbox.create("code-interpreter-v1", {
  apiKey: process.env.E2B_API_KEY,
  apiUrl: process.env.E2B_API_URL,
  domain: process.env.E2B_DOMAIN,
  timeoutMs: 300_000, // 毫秒
});
try {
  console.log((await sandbox.commands.run("echo hello")).stdout.trim());
} finally {
  await sandbox.kill();
}
```

预期输出 `hello`。注意 Python 的 `timeout` 单位是秒，TypeScript 的 `timeoutMs` 单位是毫秒；默认 24 小时随 SDK 版本变化。任务完成后必须主动 `sandbox.kill()` 释放资源，超时也会终止沙箱和正在执行的命令。

### 使用自定义模板

需要预装依赖或自有镜像时，先用阿里云原生 OpenAPI 凭证提交模板构建，状态变为 `ready` 后把 `code-interpreter-v1` 换成返回的模板 ID。创建 Sandbox 用极速版 API Key。内置模板可直接使用。

## 兼容范围与对接风险

### 已兼容的能力

1. 生命周期：`create`、`connect`、`list`、`getInfo`、`isRunning`、`setTimeout`、`pause`、`kill`。连接暂停中的 Sandbox 会触发恢复。
2. 命令与终端：`commands.run/list/connect/sendStdin/kill`、`pty`。
3. 文件目录：`files.read/write/list/exists/getInfo/makeDir/remove/rename/watchDir`、`uploadUrl`、`downloadUrl`。不支持文件自定义元数据。
4. 代码解释器：`runCode`、`createCodeContext` 等，支持执行上下文状态、流式输出和结构化结果。图表需先存为文件再下载。
5. 按模板标签创建：`Sandbox.create("模板名:标签")` 可用。
6. 端口访问 `getHost`、运行中更新出网配置 `updateNetwork` / `update_network`。`updateNetwork` 是全量替换，每次要重提保留项；`allowPublicTraffic`、`maskRequestHost` 仅创建时可设。

### API 行为差异（易踩坑）

1. Create Sandbox 不支持幂等键，重复提交会创建多个 Sandbox。
2. List Sandbox 不支持按模板或时间区间筛选，无排序选项，默认分页大小与 E2B 不同。
3. Get Sandbox 不返回 `pauseMode`，已暂停实例不提供内存保留状态。
4. Connect Sandbox 会恢复暂停实例，服务端拒绝 `memory=false`，不提供 reboot。
5. Create Snapshot：同 Team 内相同短名和标签再次创建会名称冲突；短名相同、标签不同可并存。

### 受限或不兼容

1. E2B Volume 管理不兼容，改用阿里云 SDK 管理 Volume 再按名称挂载。
2. E2B Template V3（`POST /v3/templates`）不兼容；模板标签 API（`assignTags/getTags/removeTags`）暂不支持。
3. E2B Sandbox Logs 可能返回空结果，正式采集用阿里云日志采集配置。E2B Metrics 的 CLI/SDK/REST 不承诺兼容，指标在控制台看。
4. 出站 SOCKS5 代理、代理隧道、BYOC、托管 MCP Gateway 不在兼容范围，访问云内私有服务用 VPC 能力。
5. Team、API Key、Volume、配额在控制台或阿里云原生 OpenAPI 管理，不在 E2B 客户端内管理。

## 阿里云扩展能力

对接业务代码仍用 E2B SDK/CLI，以下能力走阿里云侧配置：

1. VPC 网络：让沙箱访问同专有网络内的数据库、缓存、NAS 或内部 API。
2. 自定义域名：为沙箱内服务配置自有域名和证书。
3. 云存储挂载：创建时挂载 OSS Bucket 或子目录，或保存 OSS / AgenticFS 挂载配置后按 Volume 名称引用。
4. 监控与日志：查看运行状态和资源用量，采集输出到日志服务 SLS。
5. Team 配额：按 Team 设置 CPU、内存配额。

## 待确认事项

「对接」的落地对象在本环境里没有明确代码仓库。确认两点后可以直接进入实施：

1. 接入目标：新建服务对接极速版，还是把现有 E2B 应用迁到极速版，或对接容器版 K8s API。
2. 沙箱用途：代码执行、浏览器自动化、桌面操作还是移动端，决定选哪个模板和沙箱形态。

## 依据

1. 产品概述：https://help.aliyun.com/zh/agent-sandbox/product-overview/agent-sandbox-overview.md
2. SDK 快速入门：https://help.aliyun.com/zh/agent-sandbox/using-the-cloud-sandbox-via-the-sdk.md
3. E2B 兼容说明：https://help.aliyun.com/zh/agent-sandbox/e2b-compatibility-explanation.md
4. API Key 创建与管理：https://help.aliyun.com/zh/agent-sandbox/create-api-key.md
5. 完整文档索引：https://help.aliyun.com/zh/agent-sandbox/llms.txt
