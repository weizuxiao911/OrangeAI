import { Match, Switch, createSignal, onCleanup, onMount } from "solid-js"
import { McpPanel, SkillsPanel } from "../SettingsModal"
import "./SkillsConnectorsModal.css"

interface SkillsConnectorsModalProps {
  readonly onClose: () => void
  readonly onToast: (message: string) => void
}

type Tab = "skills" | "mcp"

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </svg>
)

export const SkillsConnectorsModal = (props: SkillsConnectorsModalProps) => {
  const [tab, setTab] = createSignal<Tab>("skills")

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
        class="model-modal skills-modal"
        role="dialog"
        aria-modal="true"
        aria-label="技能与连接器"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="settings-head">
          <div class="settings-head__text">
            <strong>技能 · 连接器</strong>
            <span>管理可调用的技能与 MCP 连接</span>
          </div>
          <button class="settings-close" aria-label="关闭" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </header>

        <div class="skills-tabs" role="tablist" aria-label="技能与连接器">
          <span
            class="skills-tabs__thumb"
            classList={{ "is-mcp": tab() === "mcp" }}
            aria-hidden="true"
          />
          <button
            type="button"
            class="skills-tab"
            classList={{ "is-active": tab() === "skills" }}
            role="tab"
            aria-selected={tab() === "skills"}
            onClick={() => setTab("skills")}
          >
            技能
          </button>
          <button
            type="button"
            class="skills-tab"
            classList={{ "is-active": tab() === "mcp" }}
            role="tab"
            aria-selected={tab() === "mcp"}
            onClick={() => setTab("mcp")}
          >
            连接器
          </button>
        </div>

        <div class="settings-body skills-body">
          <Switch>
            <Match when={tab() === "skills"}>
              <div class="skills-view">
                <SkillsPanel />
              </div>
            </Match>
            <Match when={tab() === "mcp"}>
              <div class="skills-view">
                <McpPanel onToast={props.onToast} />
              </div>
            </Match>
          </Switch>
        </div>
      </section>
    </div>
  )
}
