# chatbot适配设计

## 一句话定位

对话界面用统一的内容宽度约束消息与输入区，输入框保持底部留白，高度随草稿内容变化，宽屏下内容集中且输入始终可见。

## 布局

内容宽度由 `--content` 统一约束，取值为 `66rem`。消息列表、空态、输入框、任务页与面板宿主共用该值；侧栏宽度独立，工作区打开时输入框按面板宽度铺开。

```mermaid
flowchart LR
    A[对话面板] --> B[消息区<br/>内容宽度约束]
    A --> C[输入区<br/>底部留白]
    C --> D[输入框<br/>高度自适应]
```

## 输入框

1. 输入框外层的底部留白在各断点与工作区场景下保持一致。
2. 输入框默认高度为四行；草稿内容超过默认高度时按 `scrollHeight` 增高，超过 `12rem` 后出现内部滚动，清空后回到默认高度。
3. 输入框外框保留最小高度，短草稿时外框尺寸稳定。
4. 高度重算后跟随光标位置，输入末尾与草稿恢复时保持可见。

```mermaid
flowchart TD
    A[草稿变化] --> B[计算 scrollHeight]
    B --> C{超过默认高度}
    C -->|是| D[按 scrollHeight 增高]
    C -->|否| E[保持默认高度]
    D --> F{超过 12rem}
    F -->|是| G[内部滚动]
    F -->|否| H[无滚动条]
```

## 实现位置

1. `apps/web/src/styles/base.css`：内容宽度 token。
2. `apps/web/src/components/Chatbot/Chatbot.css`：输入区底部留白、输入框高度约束、各断点一致性。
3. `apps/web/src/components/Chatbot/index.tsx`：草稿变化时的高度重算与光标跟随。
