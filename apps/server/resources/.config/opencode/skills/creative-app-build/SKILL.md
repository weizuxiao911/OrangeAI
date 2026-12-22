---
name: creative-app-build
description: 创意APP开发工作台的黄金模板与统一技术选型规范：TypeScript 全链路、Fastify+TypeBox+Drizzle、每应用独立 SQLite、uni-app 三端（H5/微信小程序/App）、共享契约、测试与验收清单。生成或迭代创意 APP 工程时使用。
---

# Skill: 创意 APP 黄金模板规范

这套规范把「统一技术选型」固化成可复用的工程骨架：创作者只描述业务，AI 按黄金模板填充业务实体、页面与接口，保证每次产物都能跑、能测、能带走。

## 1. 统一技术选型

| 层 | 选型 | 约束 |
| --- | --- | --- |
| 语言 | TypeScript 全链路 | 后端、壳、共享契约同语言 |
| 仓库 | pnpm workspace 单仓 | 平台、模板、每应用目录物理隔离 |
| 应用后端 | Fastify + TypeBox + Drizzle ORM | 插件化；TypeBox 直出 OpenAPI；Drizzle 统一 SQLite / Postgres |
| 数据库 | 每应用独立 SQLite；平台运营库独立 | 文件名 `<app_id>.sqlite`，按应用分区 |
| 前端壳 | uni-app（Vue3 + TS） | 一套代码出 H5、微信小程序、App |
| 平台后台 | Vue3 + Element Plus | 管理账号、应用目录、订阅、用量与审计 |
| 测试 | Vitest + Playwright | 单元 / 集成 / 端到端 |
| 部署 | Docker 多阶段构建 | 每应用独立镜像实例，单进程 API + 静态托管 |

三端边界：H5 与微信小程序按模板出可运行 / 可导入产物；移动端 App 出 uni-app App 端工程，打包与上架需要开发证书、平台账号与审核，属于外部依赖，交付时写清步骤，不承诺一键上架。

## 2. 双面架构与数据分区

- **平台运营面**：一个统一后台，管理账号、订阅计费、应用目录、生成任务、模型调用与审计，使用独立平台库。
- **应用运行时面**：每个应用一个独立后端进程、一个 SQLite 文件、一个目录；平台按 `app_id` 路由和编排，负责端口、健康检查、日志、备份与生命周期。
- **删除语义**：应用软删除进回收站，数据与目录保留可恢复；彻底删除只清理该应用目录与 SQLite 文件，平台库仅保留审计记录。

## 3. 黄金模板目录

```text
repo/
  platform/                       # 平台运营面（统一后台）
  templates/golden/               # 黄金骨架，只读基线
  apps/<app_id>/
    package.json                  # pnpm workspace 成员，统一 dev/build/test/smoke 脚本
    server/                       # Fastify 单进程：API + 托管 H5 产物 + SQLite
      src/index.ts                # 启动、/health、静态托管、错误处理
      src/routes/                 # 业务路由（TypeBox Schema 校验）
      src/db/                     # Drizzle schema、迁移与连接
    shell/                        # uni-app（Vue3 + TS）
      src/pages/                  # 业务页面
      src/api/                    # 从共享契约生成的类型化请求层
      src/platform/               # 可选：平台登录、支付适配
    shared/                       # 契约唯一来源：TypeBox Schema → openapi.json + api.ts
    data/<app_id>.sqlite          # 应用数据（gitignore）
    Dockerfile                    # 多阶段构建
    README.md                     # 启动、配置、三端产物与上线前置条件
  pnpm-workspace.yaml
```

机器可读模板清单见 `assets/template-spec.json`。

## 4. 模板固化关键路径

以下由黄金模板写死，AI 不逐次重写：认证（JWT 或 session token；H5 用 Cookie，小程序/App 用 header）、统一响应与错误格式、分页、文件上传、`/health` 健康检查、结构化日志、CORS / 限流、H5 静态托管。AI 只生成业务实体、数据模型、页面、路由与对应测试，避免漏配置导致产物起不来。

## 5. 生成与迭代流水线

1. 澄清业务：目标端、页面清单、数据实体、核心流程与验收标准；只问影响形态或数据模型的取舍。
2. 生成工程：从 `templates/golden/` 复制骨架到 `apps/<app_id>/`，填业务代码与共享契约。
3. 构建与冒烟：`pnpm typecheck`、`pnpm test`、`pnpm build`，启动服务并请求 `/health` 与关键业务接口。
4. 预览与三端产物：H5 本地单端口预览；小程序构建 `build:mp-weixin` 导入微信开发者工具；App 构建 `build:app` 并附打包前置条件。
5. 对话迭代：按用户反馈定位文件、最小改动、同步契约、重跑冒烟并刷新预览。

## 6. 验收清单

1. 从一句需求描述出发，完成生成、构建、启动与 H5 预览，全程无需手写代码。
2. 对话提出一处修改后预览可见变化，共享契约类型同步更新。
3. 创建两个应用并各写一条数据，用 API 实测互相不可见。
4. 删除应用后其目录与 SQLite 文件消失，平台库仅保留审计记录。
5. 小程序产物可导入微信开发者工具并通过编译。
6. H5 与小程序壳对同一后端契约的端到端测试均通过。
7. 移动端 App 工程可按 uni-app App 端流程编译，打包前置条件在 README 写清。
8. `typecheck` / `test` / `build` 全过，关键接口冒烟返回 200。

## 7. 边界与失败处理

- 构建或冒烟失败先定位模板与 Schema，修到通过再交付，不交半成品。
- 小程序域名校验、备案、审核与 App 证书属外部依赖，开发期跳过校验，上线清单单列。
- 首批不做：多人实时协作、应用市场、自定义域名、任意第三方依赖自动安装、服务端任意代码沙箱。
