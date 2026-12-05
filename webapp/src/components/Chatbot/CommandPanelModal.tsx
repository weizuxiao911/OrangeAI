import { Show, onCleanup, onMount } from "solid-js"
import { McpPanel, PluginsPanel } from "../SettingsModal"
import "./CommandPanelModal.css"

export type CommandPanelKind = "mcp" | "plugins"

interface CommandPanelModalProps {
  readonly kind: CommandPanelKind
  readonly onClose: () => void
  readonly onToast: (message: string) => void
}

const closeIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </svg>
)

const META: Record<CommandPanelKind, { title: string; subtitle: string }> = {
  mcp: { title: "MCP 服务", subtitle: "连接 / 断开 / 认证 MCP 服务器" },
  plugins: { title: "插件", subtitle: "查看与管理已加载插件" },
}

/**
 * 单一命令的独立面板（非 tab modal）——对齐 TUI：一个命令一个可操作界面。
 * 复用 SettingsModal 里已有的完整能力面板，不丢功能。
 */
export const CommandPanelModal = (props: CommandPanelModalProps) => {
  const meta = () => META[props.kind]

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        class="model-modal command-panel"
        role="dialog"
        aria-modal="true"
        aria-label={meta().title}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="settings-head command-panel__head">
          <div class="settings-head__text">
            <strong>{meta().title}</strong>
            <span>{meta().subtitle}</span>
          </div>
          <button class="settings-close" aria-label="关闭" onClick={props.onClose}>
            {closeIcon}
          </button>
        </header>

        <div class="settings-body command-panel__body">
          <Show when={props.kind === "mcp"}>
            <McpPanel onToast={props.onToast} />
          </Show>
          <Show when={props.kind === "plugins"}>
            <PluginsPanel />
          </Show>
        </div>
      </section>
    </div>
  )
}
