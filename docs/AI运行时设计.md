# AI运行时设计

## 一句话定位

AI 运行时是整套底座的"大脑"：它是一个基于 `@opencode/sdk` 实现的**嵌入进程服务**，向上提供完整的 Harness 能力，让上层工作台无需重复造 AI 能力即可直接使用。

## 技术选型初衷

底层 Harness 不自建，而是基于 `@opencode/sdk` 实现嵌入进程服务的 AI 运行时。目的是**内置完整的 Harness 能力**，让工作台开箱即用地拥有一套成熟的 AI 基础设施，而不是逐个拼装。

内置能力包括：

1. **模型及服务商（provider / model）**：接入多家服务商与模型，用户连上 API Key 即可用；免费模型与自连 provider 并存。
2. **智能体 / 多智能体（agent）**：专家角色（primary / subagent / all）体系，支持主专家调度子智能体并行工作。
3. **上下文治理**：会话、压缩（`/compact`）、分支（`/fork`）、导出等，管理长期对话的上下文。
4. **权限体系（permission）**：工具调用的分级授权，读写会话目录外文件、执行命令等由运行时弹窗授予。
5. **技能（SKILL）**：可复用的任务步骤与规范，按需触发。
6. **MCP Server 集成（connector）**：对接外部服务与数据源的连接器。
7. **插件机制（plugin）**：通过插件自定义功能拓展，满足内置能力之外的定制需求。
8. **后台长期运行（automation）**：原生支持定时任务与后台自主执行，不依赖外部调度器。

## 实现形态

```mermaid
graph TD
    server[server 本仓]
    server --> host[host.ts 嵌入式 host<br/>基于 @opencode/sdk + 内存 fetch transport]
    server --> listen[server.ts Fastify 监听层<br/>OpenCode V2 HTTP/SSE 契约]
    server --> template[resources/.config/opencode<br/>出厂配置模板]
    host --> client[OpenCode client<br/>session / event 等完整 API]
    host --> scheduler[fork Automation.Service.run<br/>后台长期运行调度器]
    host --> credential[全局凭据导入 / 工作区访问校验]
    template --> config[model / default_agent / plugins<br/>agents 开关]
```

要点：

- **嵌入而非外挂**：host 跑在 server 进程内，通过内存 transport 通信，不另起 `opencode serve` 进程。
- **单一运行时**：server 既托管 webapp，又提供 AI 能力，上层工作台只通过 HTTP/SSE 消费。
- **配置驱动能力面**：出厂 `opencode.json` 声明模型、默认专家、插件与内置 agent 的启停（`build` / `plan` 默认放出）；专家/技能/插件/连接器四类能力由配置根表达。

## 职责边界

**注意：AI 运行时服务（`apps/server`）是稳定的架构与功能服务，只提供原子能力；业务规则由 `apps/web` 按场景对接业务系统或编排后接入 server。不在 server 里为某类业务实现定制功能。**

```mermaid
graph LR
    subgraph server[apps/server 稳定运行时]
        S[原子能力<br/>模型 / 智能体 / 上下文 / 权限<br/>技能 / MCP / 插件 / 定时任务]
    end
    subgraph web[apps/web 业务容器]
        W1[按业务规则对接业务系统]
        W2[编排业务规则]
        W3[场景 UI 与交互]
    end
    W1 --> S
    W2 --> S
    W3 --> S
    S -.仅暴露原子能力.-> W1 & W2 & W3
```

server 的稳定体现在：它不随业务变化而改。新增业务场景只改 web 的编排与配置，不动 server。定制逻辑落在 web 或配置根（专家、技能、插件、连接器），server 只承载通用机制。

## 设计原则

1. **复用成熟 Harness**：底层 AI 能力交给 `@opencode/sdk`，本仓只做嵌入、托管与配置，不重复实现模型/智能体/权限等机制。
2. **能力内置、边界清晰**：Harness 能力完整内置，但运行时只提供机制；具体业务能力由配置根（专家、技能、插件、连接器）生长。
3. **server 稳定、web 编排**：server 只提供原子能力，不承载业务规则；业务对接与编排由 web 完成，不为某类业务在 server 定制功能。
4. **进程内嵌、接口统一**：host 内嵌于 server，对外只暴露标准 OpenCode V2 契约，前端与 AI 能力解耦。
5. **长期运行原生支持**：后台调度器随 host 启动，定时任务到期在独立会话执行，支撑「设定一次、长期运转」。

## 相关位置

- 嵌入 host：`apps/server/src/host.ts`（`@opencode/sdk` / `@opencode/client` / `@opencode/core`）。
- 监听层与契约：`apps/server/src/server.ts`、`apps/server/src/contract/openapi.json`。
- 出厂配置：`apps/server/resources/.config/opencode/opencode.json`。
- 能力约定与命令：`apps/server/resources/.config/opencode/AGENTS.md`。
