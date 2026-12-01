# Webapp 预设

这里是 webapp 自己的预设资产，不是 server 配置，也不进入 OpenCode 配置根。

```text
presets/
  panels/                    面板 MDX（预留，当前入口未接入）
    workbench.mdx
    tasks.mdx
    capabilities.mdx
  workbenches/
    task-center.json         任务中心预设（标题、说明、快捷提示）
```

规则：

1. 面板、工作流等 UI 预设属于 webapp 域；欢迎页 MDX 在配置根的 `apps/dashboard.mdx`。
2. 预设通过静态资源加载，不新增 `/api/ui/*` 这种 server UI 接口。
3. 预设只调用 server 的 OpenCode 原子能力与通用文件能力。
4. 面板运行时上下文（会话、消息、文件、配置）由 webapp 注入，server 不感知“工作台/定时任务”等业务概念。
5. `panels/` 目前没有可达入口（`PanelHost` 不在侧栏枚举内），修改前先确认入口是否接回。
