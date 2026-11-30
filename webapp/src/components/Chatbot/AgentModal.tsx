import { For, Show, createMemo, onCleanup, onMount } from "solid-js"
import "./AgentModal.css"

export interface AgentModalItem {
  readonly id: string
  readonly name: string
  readonly description?: string | undefined
  readonly mode?: string | undefined
}

interface AgentModalProps {
  readonly agents: readonly AgentModalItem[]
  readonly selected: string | null
  readonly onSelect: (agent: AgentModalItem) => void
  readonly onClose: () => void
}

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </svg>
)

/** 召唤专家弹框：只负责选择，不管管理。管理在「专家·技能·连接器」页。 */
export const AgentModal = (props: AgentModalProps) => {
  onMount(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  const ordered = createMemo(() =>
    [...props.agents].sort((left, right) => left.name.localeCompare(right.name, "zh-CN")),
  )
  const selectable = createMemo(() =>
    ordered().filter((agent) => agent.mode === "primary" || agent.mode === "all"),
  )

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        class="model-modal agent-modal"
        role="dialog"
        aria-modal="true"
        aria-label="召唤专家"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head model-modal__head--sub">
          <strong>召唤专家</strong>
          <span class="grow" />
          <button class="icon-button" aria-label="关闭" onClick={props.onClose}>
            <CloseIcon />
          </button>
        </header>

        <div class="model-modal__body">
          <div class="agent-modal__list">
            <Show when={selectable().length === 0}>
              <div class="model-state">暂无可召唤的专家</div>
            </Show>
            <For each={selectable()}>
              {(agent) => (
                <button
                  type="button"
                  class="choice-item"
                  classList={{ "is-selected": props.selected === agent.id }}
                  onClick={() => {
                    props.onSelect(agent)
                    props.onClose()
                  }}
                >
                  <span class="choice-item__body">
                    <span>{agent.name}</span>
                    <Show when={agent.description}>
                      <small>{agent.description}</small>
                    </Show>
                  </span>
                  <svg class="model-item__check" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m4.5 12.5 4.8 4.8L19.5 7" />
                  </svg>
                </button>
              )}
            </For>
          </div>
        </div>
      </section>
    </div>
  )
}
