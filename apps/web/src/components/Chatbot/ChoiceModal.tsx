import { For, Show } from "solid-js"
import "./ChoiceModal.css"

export interface ChoiceItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
}

interface ChoiceModalProps {
  readonly title: string
  readonly items: readonly ChoiceItem[]
  readonly selected: string | null
  readonly onSelect: (item: ChoiceItem) => void
  readonly onClose: () => void
}

export const ChoiceModal = (props: ChoiceModalProps) => (
  <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
    <section
      class="model-modal model-modal--choices"
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <header class="model-modal__head model-modal__head--sub">
        <strong>{props.title}</strong>
        <span class="grow" />
      </header>
      <div class="model-modal__body">
        <Show when={props.items.length === 0}>
          <div class="model-state">暂无可用选项</div>
        </Show>
        <For each={props.items}>
          {(item) => (
            <button
              class="choice-item"
              classList={{ "is-selected": props.selected === item.id }}
              onClick={() => {
                props.onSelect(item)
                props.onClose()
              }}
            >
              <span class="choice-item__body">
                <span>{item.label}</span>
                <Show when={item.detail}>
                  <small>{item.detail}</small>
                </Show>
              </span>
              <svg class="model-item__check" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m4.5 12.5 4.8 4.8L19.5 7" />
              </svg>
            </button>
          )}
        </For>
      </div>
    </section>
  </div>
)
